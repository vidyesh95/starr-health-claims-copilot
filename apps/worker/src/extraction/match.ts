import type { Bbox } from "@starr/contracts";
import type { OcrWord, PageReading } from "./types.ts";

/** Lowercase words and numbers; keeps Devanagari; "5,300.00" becomes "5300". */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(/(\d)\.00?(?!\d)/g, "$1")
    .split(/[^\p{L}\p{M}\p{N}.]+/u)
    .map((t) => t.replace(/^\.+|\.+$/g, ""))
    .filter(Boolean);
}

/** The number a token prints, if it is one. "rs." and "/-" decorations are ignored. */
export function numberIn(text: string): number | null {
  const cleaned = text.replace(/^(₹|rs\.?|inr)/i, "").replace(/\/-$/, "").replace(/,/g, "");
  return /^\d+(\.\d{1,2})?$/.test(cleaned) ? Number(cleaned) : null;
}

export const sameAmount = (a: number, b: number) => Math.abs(a - b) <= 1;

const ocrNumbers = (words: OcrWord[]) => words.map((w) => numberIn(w.text)).filter((n): n is number => n !== null);

export function ocrHasAmount(words: OcrWord[], amount: number): boolean {
  return ocrNumbers(words).some((n) => sameAmount(n, amount));
}

export function amountsOf(reading: PageReading): number[] {
  const total = reading.fields.statedTotal?.value;
  return [...reading.lines.map((l) => l.amount), ...(total === undefined ? [] : [total])];
}

const oneDigitApart = (a: number, b: number) => {
  const x = String(Math.round(a));
  const y = String(Math.round(b));
  return x.length === y.length && [...x].filter((c, i) => c !== y[i]).length === 1;
};

/**
 * Amounts where the OCR printed a different number: the model's figure is absent
 * and an unclaimed OCR number differs from it by one digit. A figure the OCR
 * simply dropped or garbled is not a disagreement.
 */
export function ocrDisagreements(reading: PageReading, words: OcrWord[]): number[] {
  const claimed = amountsOf(reading);
  const unclaimed = ocrNumbers(words).filter((n) => !claimed.some((c) => sameAmount(c, n)));
  return claimed.filter((a) => a >= 100 && !ocrHasAmount(words, a) && unclaimed.some((n) => oneDigitApart(a, n)));
}

function union(boxes: Bbox[]): Bbox {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

/** Box of a quote: the best matching OCR row, plus an amount set slightly off that row. */
export function locate(quote: string, words: OcrWord[]): Bbox | null {
  const wanted = new Set(tokens(quote));
  if (wanted.size === 0) return null;
  const rows = new Map<string, OcrWord[]>();
  for (const word of words) {
    if (!tokens(word.text).some((t) => wanted.has(t))) continue;
    const row = rows.get(word.lineKey);
    if (row) row.push(word);
    else rows.set(word.lineKey, [word]);
  }
  const best = [...rows.values()].sort((a, b) => b.length - a.length)[0];
  if (!best || best.length / wanted.size < 0.4) return null;
  const box = union(best.map((w) => w.bbox));
  const distance = (w: OcrWord) => Math.abs(w.bbox.y - box.y);
  const amounts = words
    .filter((w) => !best.includes(w) && (numberIn(w.text) ?? 0) >= 100 && tokens(w.text).some((t) => wanted.has(t)))
    .filter((w) => distance(w) <= box.height * 2)
    .sort((a, b) => distance(a) - distance(b));
  return amounts[0] ? union([box, amounts[0].bbox]) : box;
}
