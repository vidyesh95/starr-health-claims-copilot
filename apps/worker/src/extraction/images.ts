import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import type { ExtractionFile, PageImage } from "./types.ts";

const run = promisify(execFile);
const MAX_SIDE = 1800;
const MAX_PDF_PAGES = 80;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type FileKind = "pdf" | "jpeg" | "png";

export function detectKind(bytes: Uint8Array): FileKind | null {
  const starts = (...magic: number[]) => magic.every((byte, i) => bytes[i] === byte);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "pdf";
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  return null;
}

/** 256-bit difference hash, as 64 hex digits. */
async function differenceHash(jpeg: Uint8Array): Promise<string> {
  const pixels = await sharp(jpeg).greyscale().resize(17, 16, { fit: "fill" }).raw().toBuffer();
  let bits = "";
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) bits += pixels[y * 17 + x]! > pixels[y * 17 + x + 1]! ? "1" : "0";
  }
  return BigInt(`0b${bits}`).toString(16).padStart(64, "0");
}

async function normalise(bytes: Uint8Array): Promise<PageImage> {
  const { data, info } = await sharp(bytes)
    .rotate() // applies the EXIF orientation
    .flatten({ background: "#ffffff" })
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height, perceptualHash: await differenceHash(data) };
}

async function pdfPages(bytes: Uint8Array): Promise<PageImage[]> {
  const dir = await mkdtemp(join(tmpdir(), "claim-pdf-"));
  try {
    const input = join(dir, "input.pdf");
    await writeFile(input, bytes);
    await run(
      "pdftoppm",
      ["-png", "-scale-to", String(MAX_SIDE), "-f", "1", "-l", String(MAX_PDF_PAGES + 1), input, join(dir, "page")],
      { timeout: 120_000 },
    );
    const names = (await readdir(dir)).filter((name) => name.endsWith(".png")).sort();
    // Refuse rather than drop pages silently: an unreadable file sends the claim to an officer.
    if (names.length > MAX_PDF_PAGES) throw new Error(`PDF has more than ${MAX_PDF_PAGES} pages`);
    const pages: PageImage[] = [];
    for (const name of names) pages.push(await normalise(await readFile(join(dir, name))));
    return pages;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function rasterize(file: ExtractionFile): Promise<PageImage[]> {
  if (file.bytes.length > MAX_FILE_BYTES) throw new Error("file is larger than 25 MB");
  const kind = detectKind(file.bytes);
  if (!kind) throw new Error("file is not a PDF, JPG or PNG");
  return kind === "pdf" ? pdfPages(file.bytes) : [await normalise(file.bytes)];
}
