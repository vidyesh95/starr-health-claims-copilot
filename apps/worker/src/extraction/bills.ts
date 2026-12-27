import { amountsOf, ocrHasAmount, sameAmount, tokens } from "./match.ts";
import type { ExtractedPage, ReadLine } from "./types.ts";

export type BillPage = ExtractedPage & { reading: NonNullable<ExtractedPage["reading"]> };

export interface Bill {
  /** Pages that count, in order. */
  pages: BillPage[];
  lines: { page: BillPage; line: ReadLine }[];
  lineSum: number;
  statedTotal: { page: BillPage; value: number } | null;
}

/**
 * Applies the room header to the bill's room row. It may be printed on another page
 * of the same bill, and only a single room row can be attributed to it.
 */
function withRoom(lines: Bill["lines"], pages: BillPage[]): Bill["lines"] {
  const header = pages.find((p) => p.reading.room)?.reading.room;
  const rooms = lines.filter(({ line }) => line.category === "room" || line.category === "icu");
  if (!header || rooms.length !== 1) return lines;
  return lines.map((entry) => {
    if (entry !== rooms[0]) return entry;
    const { line } = entry;
    const category = header.icu ? "icu" : line.category;
    return { ...entry, line: { ...line, category, rate: line.rate ?? header.rate, quantity: line.quantity ?? header.days } };
  });
}

export interface Repeat {
  page: BillPage;
  original: BillPage;
  /** False when the two scans were read with different rows or totals. */
  identical: boolean;
}

export const billPages = (pages: ExtractedPage[]): BillPage[] =>
  pages.filter((p): p is BillPage => p.reading?.pageType === "bill");

const billNumber = (page: BillPage) => (page.reading.fields.billNumber?.value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const totalOf = (page: BillPage) => page.reading.fields.statedTotal?.value;
const sum = (lines: ReadLine[]) => lines.reduce((total, l) => total + l.amount, 0);

const similar = (a: string, b: string) => {
  const x = new Set(tokens(a));
  const y = tokens(b);
  return y.filter((t) => x.has(t)).length >= Math.min(x.size, y.length) / 2;
};

/** Share of rows (by amount and description) the two pages have in common. */
function overlap(a: ReadLine[], b: ReadLine[]): number {
  const left = [...b];
  let matched = 0;
  for (const line of a) {
    const i = left.findIndex((o) => sameAmount(o.amount, line.amount) && similar(o.description, line.description));
    if (i < 0) continue;
    left.splice(i, 1);
    matched++;
  }
  return matched / Math.max(a.length, b.length, 1);
}

const oneEditApart = (a: string, b: string) =>
  a.length === b.length && [...a].filter((c, i) => c !== b[i]).length === 1;

/** Whether two bill pages are two scans of the same printed page. Content decides, not the image. */
export function isRepeat(a: BillPage, b: BillPage): { identical: boolean } | null {
  const [ra, rb] = [a.reading, b.reading];
  if (ra.printedPageNumber && rb.printedPageNumber && ra.printedPageNumber !== rb.printedPageNumber) return null;
  const [na, nb] = [billNumber(a), billNumber(b)];
  const [da, db] = [ra.fields.billDate?.value, rb.fields.billDate?.value];
  if (da && db && da !== db) return null;
  const [ta, tb] = [totalOf(a), totalOf(b)];
  const bothTotals = ta !== undefined && tb !== undefined;
  const share = overlap(ra.lines, rb.lines);
  const sameRows = ra.lines.length === rb.lines.length && share === 1;

  // If the printed total needs both pages' rows, they are consecutive pages.
  const total = ta ?? tb;
  if (total !== undefined && ra.lines.length && rb.lines.length) {
    if (sameAmount(sum(ra.lines) + sum(rb.lines), total) && !sameAmount(sum(ra.lines), total)) return null;
  }

  const totalsAgree = !bothTotals || sameAmount(ta, tb);
  if (na && nb && na !== nb) {
    // A misread bill number: everything else must match.
    return oneEditApart(na, nb) && da && db && bothTotals && totalsAgree && sameRows && ra.lines.length > 1
      ? { identical: true }
      : null;
  }
  const sameNumber = na !== "" && na === nb;
  if (sameRows && totalsAgree) {
    if (ra.lines.length > 1 || (sameNumber && (ra.lines.length === 1 || bothTotals))) return { identical: true };
  }
  // Same bill, same size, one scan misread a figure or the total.
  if (sameNumber && ra.lines.length === rb.lines.length && ra.lines.length > 1) {
    if ((totalsAgree && bothTotals && share >= 0.7) || share === 1) return { identical: false };
  }
  return null;
}

/** Which of two scans to count: the one that agrees with itself and with the OCR. */
function quality(page: BillPage): number {
  const total = totalOf(page);
  const adds = total !== undefined && sameAmount(sum(page.reading.lines), total) ? 1000 : 0;
  return adds + amountsOf(page.reading).filter((a) => ocrHasAmount(page.ocr, a)).length;
}

export function findRepeats(pages: ExtractedPage[]): Repeat[] {
  const kept: BillPage[] = [];
  const repeats: Repeat[] = [];
  for (const page of billPages(pages).sort((a, b) => quality(b) - quality(a))) {
    let found: Repeat | null = null;
    for (const original of kept) {
      const match = isRepeat(original, page);
      if (match) {
        found = { page, original, ...match };
        break;
      }
    }
    if (found) repeats.push(found);
    else kept.push(page);
  }
  return repeats;
}

/** Groups the counted bill pages into distinct bills. */
export function assembleBills(pages: ExtractedPage[]): Bill[] {
  const counted = billPages(pages).filter((p) => !p.duplicateOf);
  const numbers = [...new Set(counted.map(billNumber).filter(Boolean))];
  const groups = new Map<string, BillPage[]>();
  for (const page of counted) {
    // A continuation page without a number belongs to the only numbered bill.
    const key = billNumber(page) || (numbers.length === 1 ? numbers[0]! : "");
    groups.set(key, [...(groups.get(key) ?? []), page]);
  }
  return [...groups.values()].map((group) => {
    const ordered = [...group].sort((a, b) => (a.reading.printedPageNumber ?? 0) - (b.reading.printedPageNumber ?? 0));
    const lines = ordered.flatMap((page) => page.reading.lines.map((line) => ({ page, line })));
    // Earlier pages may print running subtotals; the grand total is the largest.
    const totals = ordered.flatMap((page) => {
      const value = totalOf(page);
      return value === undefined ? [] : [{ page, value }];
    });
    return {
      pages: ordered,
      lines: withRoom(lines, ordered),
      lineSum: sum(lines.map((l) => l.line)),
      statedTotal: totals.sort((a, b) => b.value - a.value)[0] ?? null,
    };
  });
}
