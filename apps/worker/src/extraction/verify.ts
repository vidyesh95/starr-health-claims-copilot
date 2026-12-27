import { assembleBills, findRepeats } from "./bills.ts";
import { candidates, normalised } from "./merge.ts";
import { amountsOf, ocrDisagreements, ocrHasAmount, sameAmount } from "./match.ts";
import type { ExtractedPage, ExtractionWarning, PageReading, ReadFields, ReadLine, WarningCode } from "./types.ts";

export interface Problem {
  code: WarningCode;
  message: string;
  page: ExtractedPage;
}

const lineIsOff = (l: ReadLine) =>
  l.quantity != null && l.rate != null && !sameAmount(l.quantity * l.rate, l.amount);

/** Everything that must be re-read before it may count against the claim. */
export function findProblems(pages: ExtractedPage[]): Problem[] {
  const problems: Problem[] = [];
  const add = (code: WarningCode, message: string, ...targets: ExtractedPage[]) =>
    problems.push(...targets.map((page) => ({ code, message, page })));

  for (const bill of assembleBills(pages)) {
    if (!bill.statedTotal) add("field_missing", "bill has no printed total", ...bill.pages);
    else if (!sameAmount(bill.lineSum, bill.statedTotal.value)) {
      add("total_mismatch", "bill rows do not add up to the printed total", ...bill.pages);
    }
    for (const { page, line } of bill.lines) {
      if (lineIsOff(line)) add("line_arithmetic", "quantity times rate differs from the amount", page);
    }
    if (bill.lines.length === 0) add("field_missing", "bill has no rows", ...bill.pages);
  }
  for (const page of pages) {
    if (!page.reading || page.duplicateOf) continue;
    if (ocrDisagreements(page.reading, page.ocr).length) add("amount_unconfirmed", "OCR reads a different amount", page);
  }
  for (const repeat of findRepeats(pages)) {
    if (!repeat.identical) add("reads_disagree", "two scans of one bill page read differently", repeat.page, repeat.original);
  }

  const summaries = pages.filter((p) => p.reading?.pageType === "discharge_summary");
  const fallback = summaries.length ? summaries : pages.filter((p) => p.reading?.pageType === "bill");
  for (const field of ["patientName", "admissionDate", "dischargeDate", "diagnosis"] as const) {
    if (!candidates(pages, field).length) add("field_missing", `${field} was not found`, ...fallback);
  }

  // Cross-document disagreements can become fraud flags: check the odd ones out.
  for (const field of ["patientName", "patientAge", "admissionDate", "dischargeDate"] as const) {
    const all = candidates(pages, field as keyof ReadFields);
    const count = new Map<string, number>();
    for (const c of all) count.set(normalised(c.printed.value), (count.get(normalised(c.printed.value)) ?? 0) + 1);
    if (count.size < 2) continue;
    const most = Math.max(...count.values());
    const tied = [...count.values()].filter((n) => n === most).length > 1;
    const odd = all.filter((c) => tied || count.get(normalised(c.printed.value))! < most);
    add("document_conflict", `documents print different values of ${field}`, ...odd.map((c) => c.page));
  }
  for (const page of pages) {
    const { admissionDate, dischargeDate } = page.reading?.fields ?? {};
    if (admissionDate && dischargeDate && dischargeDate.value < admissionDate.value) {
      add("document_conflict", "discharge is before admission", page);
    }
  }
  return problems;
}

/**
 * Picks between two independent readings of a page. The one with more OCR
 * confirmed amounts wins; on a tie a stronger model wins and a same-strength
 * re-read does not. Whether the numbers add up is deliberately not considered.
 */
export function reconcile(
  page: ExtractedPage,
  first: PageReading,
  second: PageReading,
  stronger: boolean,
): { reading: PageReading; usedSecond: boolean; disagreements: ExtractionWarning[] } {
  const score = (r: PageReading) => amountsOf(r).filter((a) => ocrHasAmount(page.ocr, a)).length;
  const lostRows = first.lines.length > 0 && second.lines.length === 0;
  const usedSecond =
    !lostRows &&
    ((first.lines.length === 0 && second.lines.length > 0) ||
      score(second) > score(first) ||
      (score(second) === score(first) && stronger));
  const [chosen, other] = usedSecond ? [second, first] : [first, second];

  const fields: ReadFields = { ...other.fields };
  for (const [name, value] of Object.entries(chosen.fields)) {
    if (value !== undefined) Object.assign(fields, { [name]: value });
  }

  const differ = (name: keyof ReadFields) => {
    const [a, b] = [first.fields[name]?.value, second.fields[name]?.value];
    return a !== undefined && b !== undefined && normalised(a) !== normalised(b);
  };
  const amounts = (r: PageReading) => amountsOf(r).map(Math.round).sort((a, b) => a - b).join();
  const changed = (["patientName", "patientAge", "admissionDate", "dischargeDate"] as const).filter(differ);
  const disagreements: ExtractionWarning[] = [...changed, ...(amounts(first) === amounts(second) ? [] : ["amounts"])].map(
    (what) => ({
      code: "reads_disagree",
      message: `independent reads differ on ${what}`,
      fileId: page.fileId,
      pageNumber: page.pageNumber,
    }),
  );

  return { reading: { ...chosen, room: chosen.room ?? other.room, fields }, usedSecond, disagreements };
}
