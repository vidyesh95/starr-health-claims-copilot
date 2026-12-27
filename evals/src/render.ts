/** Draws the typed cases as scanned-looking document images. Deterministic on one machine. */
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVALS_DIR, hindiCases, m7Cases, policyFor, type TypedCase } from "./cases.ts";

const WIDTH = 1000;
const HEIGHT = 1414;
const KALAM = fileURLToPath(new URL("../cases/fonts/Kalam-Regular.ttf", import.meta.url));
const NOTICE = "SYNTHETIC TEST DOCUMENT";

// Without this, Pango on macOS ignores the font file and silently draws Hindi in a system face.
// It must be set before libvips loads, hence the dynamic import.
const fontDirs = [fileURLToPath(new URL("../cases/fonts", import.meta.url)), "/System/Library/Fonts", "/Library/Fonts", "/usr/share/fonts"];
const fontWork = mkdtempSync(join(tmpdir(), "starr-fonts-"));
writeFileSync(
  join(fontWork, "fonts.conf"),
  `<?xml version="1.0"?><fontconfig>${fontDirs.map((d) => `<dir>${d}</dir>`).join("")}<cachedir>${fontWork}</cachedir></fontconfig>`,
);
process.env.FONTCONFIG_FILE = join(fontWork, "fonts.conf");
process.env.PANGOCAIRO_BACKEND = "fontconfig";
const { default: sharp } = await import("sharp");

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2 });
const dmy = (iso: string) => iso.split("-").reverse().join("/");

type TextOptions = { size?: number; bold?: boolean; end?: boolean; fill?: string };
const text = (x: number, y: number, value: string, o: TextOptions = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 21}" font-weight="${o.bold ? 700 : 400}" text-anchor="${o.end ? "end" : "start"}" fill="${o.fill ?? "#161616"}">${esc(value)}</text>`;
const rule = (y: number) => `<line x1="60" y1="${y}" x2="940" y2="${y}" stroke="#222" stroke-width="1.5"/>`;
const pairs = (rows: [string, string][], y: number, x = 60) =>
  rows.map(([k, v], i) => text(x, y + i * 32, `${k}:`, { bold: true }) + text(x + 230, y + i * 32, v)).join("");

const svg = (body: string, height = HEIGHT) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="DejaVu Sans, Helvetica, Arial, sans-serif">` +
      `<rect width="100%" height="100%" fill="#fdfdfc"/>${body}` +
      text(940, height - 30, NOTICE, { size: 18, bold: true, end: true, fill: "#9a1c1c" }) +
      `</svg>`,
  );

/** mulberry32 seeded from a string, so noise and tilt repeat exactly. */
function random(seed: string) {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 1);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Slight tilt and speckle, like a flatbed scan. */
async function scan(page: Buffer, seed: string): Promise<Buffer> {
  const next = random(seed);
  const angle = (next() < 0.5 ? -1 : 1) * (0.3 + next() * 0.7);
  const tilted = await sharp(page).rotate(angle, { background: "#e9e8e4" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { data, info } = tilted;
  for (let i = 0; i < data.length; i += info.channels) {
    if (next() > 0.006) continue;
    const shade = Math.floor(next() * 70) + 20;
    for (let c = 0; c < info.channels; c++) data[i + c] = Math.max(0, data[i + c]! - shade);
  }
  return sharp(data, { raw: info }).jpeg({ quality: 58, mozjpeg: true }).toBuffer();
}

function letterhead(c: TypedCase, title: string) {
  return (
    text(60, 80, c.hospital, { size: 36, bold: true }) +
    text(60, 112, `${c.city}  |  ${NOTICE} - not a real hospital`, { size: 17, fill: "#555" }) +
    text(60, 170, title, { size: 26, bold: true })
  );
}

function bill(c: TypedCase): Buffer {
  const head: [string, string][] = [
    ["Bill No", c.billNumber], ["Bill Date", c.dischargeDate], ["Patient", c.member.name],
    ["Age / Sex", `${c.member.age} / ${c.member.sex}`], ["Policy No", c.policyNumber],
    ["Admitted", c.admissionDate], ["Discharged", c.dischargeDate], ["Room", c.roomHeader],
  ];
  const top = 215 + head.length * 32 + 20;
  const rows = c.items
    .map((item, i) => {
      const y = top + 72 + i * 36;
      return (
        text(60, y, item.description) + text(600, y, String(item.quantity), { end: true }) +
        text(770, y, money(item.rate), { end: true }) + text(940, y, money(item.amount), { end: true })
      );
    })
    .join("");
  const end = top + 72 + c.items.length * 36;
  return svg(
    letterhead(c, "FINAL BILL / INVOICE") + pairs(head, 215) + rule(top) +
      text(60, top + 32, "Particulars", { bold: true }) + text(600, top + 32, "Qty", { bold: true, end: true }) +
      text(770, top + 32, "Rate (Rs)", { bold: true, end: true }) + text(940, top + 32, "Total (Rs)", { bold: true, end: true }) +
      rule(top + 44) + rows + rule(end) +
      text(60, end + 36, "TOTAL", { size: 24, bold: true }) + text(940, end + 36, money(c.totalBilled), { size: 24, bold: true, end: true }) +
      text(60, end + 110, "Authorised signatory (specimen)", { size: 17, fill: "#555" }),
  );
}

function summary(c: TypedCase): Buffer {
  const head: [string, string][] = [
    ["Name", c.member.name], ["Age", `${c.member.age} years`], ["Sex", c.member.sex],
    ["Date of admission", c.admissionDate], ["Date of discharge", c.dischargeDate],
    ["Diagnosis", c.diagnosis], ["Procedure", c.procedure],
  ];
  return svg(
    letterhead(c, "DISCHARGE SUMMARY") + pairs(head, 215) +
      text(60, 490, "Course in hospital:", { bold: true }) +
      c.course.map((s, i) => text(60, 526 + i * 32, s)).join(""),
  );
}

function idCard(c: TypedCase): Buffer {
  const p = policyFor(c.policyNumber);
  const plan = { smart: "Starr Smart Health", family: "Starr Family Floater", senior: "Starr Senior Care" }[p.plan];
  return svg(
    `<rect x="60" y="50" width="880" height="100" fill="#333"/>` +
      text(90, 112, "STARR HEALTH INSURANCE", { size: 34, bold: true, fill: "#fff" }) +
      pairs([["Member", c.member.name], ["Policy No", c.policyNumber], ["Plan", plan], ["DOB", p.dateOfBirth],
        ["Sum insured", `Rs ${p.sumInsured.toLocaleString("en-US")}`]], 215, 90),
    500,
  );
}

/** Pango shapes Devanagari properly (conjuncts, matras); librsvg cannot load a font file. */
async function ink(value: string, size: number) {
  const { data, info } = await sharp({
    text: { text: `<span foreground="#1d2b6f">${esc(value)}</span>`, font: `Kalam ${size}`, fontfile: KALAM, rgba: true, dpi: 72 },
  }).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

async function handwritten(header: string, lines: string[], seed: string): Promise<Buffer> {
  const next = random(`${seed}-lines`);
  const layers = [];
  let y = 210;
  for (const value of lines) {
    if (value) {
      const { input, width, height } = await ink(value, 30);
      if (width > WIDTH - 90) throw new Error(`Handwritten line too wide: ${value}`);
      layers.push({ input, left: 60 + Math.floor(next() * 14), top: y + Math.floor(next() * 7) });
      y += Math.max(58, height + 8);
    } else y += 30;
  }
  const page = await sharp(svg(header + rule(170))).composite(layers).png().toBuffer();
  return scan(page, seed);
}

async function hindiDocuments(c: TypedCase): Promise<Record<string, Buffer>> {
  const note = text(60, 150, "Handwriting-style font, not real handwriting", { size: 16, fill: "#777" });
  return {
    "prescription.jpg": await handwritten(
      text(60, 80, "Dr. Anil Verma  MBBS, MD", { size: 28, bold: true }) + text(60, 116, `${c.hospital}, ${c.city}`, { size: 19 }) + note,
      [
        "नाम: ललिता भट्ट", `उम्र: ${c.member.age} वर्ष / महिला`, `दिनांक: ${dmy(c.admissionDate)}`, "निदान: टाइफाइड बुखार", "",
        "Rx", "१. टैब. पैरासिटामोल 650 मि.ग्रा. — दिन में तीन बार, 5 दिन", "२. इंजेक्शन सेफ्ट्रिएक्सोन 1 ग्राम — दिन में दो बार",
        "३. ओ.आर.एस. का घोल थोड़ा-थोड़ा पीते रहें", "", "सलाह: अस्पताल में भर्ती करें।",
      ],
      `${c.id}-rx`,
    ),
    "discharge_note.jpg": await handwritten(
      letterhead(c, "") + note,
      [
        "डिस्चार्ज सारांश (अस्पताल से छुट्टी)", "", "मरीज़ का नाम: ललिता भट्ट", `उम्र: ${c.member.age} वर्ष     लिंग: महिला`,
        `भर्ती की तारीख: ${dmy(c.admissionDate)}`, `छुट्टी की तारीख: ${dmy(c.dischargeDate)}`, "निदान: टाइफाइड बुखार",
        "इलाज: दवाओं से उपचार (कोई ऑपरेशन नहीं)", "",
        "मरीज़ को तेज़ बुखार और कमज़ोरी के साथ भर्ती किया गया था।", "एंटीबायोटिक इंजेक्शन से हालत में सुधार हुआ।",
        "छुट्टी के समय हालत स्थिर है। एक सप्ताह बाद दिखाएँ।", "", "हस्ताक्षर: डॉ. अनिल वर्मा",
      ],
      `${c.id}-note`,
    ),
    "bill.jpg": await scan(bill(c), `${c.id}-bill`),
    "id_card.jpg": await scan(idCard(c), `${c.id}-id`),
  };
}

function write(dir: string, files: Record<string, Buffer>): number {
  mkdirSync(dir, { recursive: true });
  return Object.entries(files).reduce((sum, [name, data]) => {
    const path = join(dir, name);
    writeFileSync(path, data);
    return sum + statSync(path).size;
  }, 0);
}

const sample = (font: string, fontfile?: string) =>
  sharp({ text: { text: "भट्ट क्षत्रिय", font, ...(fontfile && { fontfile }), dpi: 72 } }).raw().toBuffer();
if ((await sample("Kalam 40", KALAM)).equals(await sample("sans 40"))) throw new Error("Kalam was not picked up");

let bytes = 0;
for (const c of m7Cases()) {
  bytes += write(join(EVALS_DIR, "cases/files", c.id), {
    "bill.jpg": await scan(bill(c), `${c.id}-bill`),
    "discharge_summary.jpg": await scan(summary(c), `${c.id}-summary`),
    "id_card.jpg": await scan(idCard(c), `${c.id}-id`),
  });
}
for (const c of hindiCases()) bytes += write(join(EVALS_DIR, "cases/hindi"), await hindiDocuments(c));
console.log(`wrote ${(bytes / 1024 / 1024).toFixed(2)} MB of documents`);
