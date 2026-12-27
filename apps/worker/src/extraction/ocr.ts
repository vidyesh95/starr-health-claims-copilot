import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import type { OcrWord, PageImage } from "./types.ts";

const run = promisify(execFile);
let languages: Promise<string> | undefined;

function installedLanguages(): Promise<string> {
  languages ??= run("tesseract", ["--list-langs"]).then(({ stdout, stderr }) => {
    const installed = `${stdout}\n${stderr}`.split("\n").map((line) => line.trim());
    return ["eng", "hin"].filter((lang) => installed.includes(lang)).join("+") || "eng";
  });
  return languages;
}

export function parseTsv(tsv: string, width: number, height: number): OcrWord[] {
  const words: OcrWord[] = [];
  for (const row of tsv.split("\n").slice(1)) {
    const cells = row.split("\t");
    const text = cells[11]?.trim();
    if (cells[0] !== "5" || !text) continue;
    words.push({
      text,
      lineKey: `${cells[2]}.${cells[3]}.${cells[4]}`,
      bbox: {
        x: Number(cells[6]) / width,
        y: Number(cells[7]) / height,
        width: Number(cells[8]) / width,
        height: Number(cells[9]) / height,
      },
    });
  }
  return words;
}

export async function tesseract(image: PageImage): Promise<OcrWord[]> {
  const dir = await mkdtemp(join(tmpdir(), "claim-ocr-"));
  try {
    const input = join(dir, "page.png");
    await writeFile(input, await sharp(image.jpeg).greyscale().normalise().png().toBuffer());
    const { stdout } = await run("tesseract", [input, "stdout", "-l", await installedLanguages(), "--psm", "4", "tsv"], {
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, OMP_THREAD_LIMIT: "1" },
    });
    return parseTsv(stdout, image.width, image.height);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
