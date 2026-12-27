import type { ExtractedClaim, PageType, Provenance } from "@starr/contracts";
import { assembleBills, type Bill } from "./bills.ts";
import { locate, ocrHasAmount, sameAmount, tokens } from "./match.ts";
import type { ExtractedPage, Printed, ReadFields } from "./types.ts";

const PRECEDENCE = {
  patientName: ["discharge_summary", "bill", "id_card", "lab_report", "prescription", "other"],
  patientAge: ["discharge_summary", "bill", "id_card", "lab_report", "prescription", "other"],
  policyNumber: ["id_card", "bill", "discharge_summary", "other"],
  hospitalName: ["bill", "discharge_summary", "lab_report", "prescription", "other"],
  billNumber: ["bill"],
  admissionDate: ["discharge_summary", "bill", "other"],
  dischargeDate: ["discharge_summary", "bill", "other"],
  diagnosis: ["discharge_summary", "bill", "prescription", "other"],
  procedureName: ["discharge_summary", "bill", "prescription", "other"],
} satisfies Partial<Record<keyof ReadFields, PageType[]>>;

export function provenance(page: ExtractedPage, quote: string, translation: string | null): Provenance {
  return {
    fileId: page.fileId,
    pageNumber: page.pageNumber,
    verbatimQuote: quote,
    translation,
    bbox: locate(quote, page.ocr),
  };
}

export interface Candidate<T> {
  page: ExtractedPage;
  printed: Printed<T>;
}

export function candidates<K extends keyof ReadFields>(pages: ExtractedPage[], name: K) {
  type T = NonNullable<ReadFields[K]> extends Printed<infer V> ? V : never;
  return pages.flatMap((page): Candidate<T>[] => {
    const printed = page.reading?.fields[name] as Printed<T> | undefined;
    return printed ? [{ page, printed }] : [];
  });
}

export const normalised = (value: unknown) => tokens(String(value)).join(" ");

/** Best candidate by document type; with `vote`, the most common value first. */
function choose<K extends keyof typeof PRECEDENCE>(pages: ExtractedPage[], name: K, vote = false) {
  const order: readonly PageType[] = PRECEDENCE[name];
  const all = candidates(pages, name).filter((c) => order.includes(c.page.reading!.pageType));
  const support = (c: (typeof all)[number]) =>
    all.filter((o) => !o.page.duplicateOf && normalised(o.printed.value) === normalised(c.printed.value)).length;
  const rank = (c: (typeof all)[number]) => order.indexOf(c.page.reading!.pageType);
  const best = [...all].sort((a, b) => (vote ? support(b) - support(a) : 0) || rank(a) - rank(b))[0];
  if (!best) return { value: null, confidence: 0, source: null };
  const agreeing = support(best);
  const confidence = all.some((o) => normalised(o.printed.value) !== normalised(best.printed.value))
    ? 0.6
    : agreeing > 1
      ? 0.95
      : 0.85;
  return {
    value: best.printed.value,
    confidence,
    source: provenance(best.page, best.printed.quote, best.printed.translation),
  };
}

function statedTotal(bills: Bill[]): ExtractedClaim["statedTotal"] {
  const totals = bills.flatMap((b) => (b.statedTotal ? [{ bill: b, ...b.statedTotal }] : []));
  const first = totals[0];
  if (!first) return { value: null, confidence: 0, source: null };
  // With several bills the claim total is their printed totals together; a bill
  // without one contributes its rows.
  const value = bills.reduce((sum, b) => sum + (b.statedTotal?.value ?? b.lineSum), 0);
  const adds = bills.every((b) => b.statedTotal && sameAmount(b.lineSum, b.statedTotal.value));
  const seen = totals.every((t) => ocrHasAmount(t.page.ocr, t.value));
  const printed = first.page.reading.fields.statedTotal!;
  return {
    value: Math.round(value * 100) / 100,
    confidence: adds && seen ? 0.98 : adds ? 0.9 : 0.6,
    source: provenance(first.page, printed.quote, printed.translation),
  };
}

export function mergeClaim(pages: ExtractedPage[]): ExtractedClaim {
  const bills = assembleBills(pages);
  const summary = pages.find((p) => p.reading?.pageType === "discharge_summary");
  const dayCare = candidates(pages, "dayCare").find((c) => c.page.reading!.pageType === "discharge_summary");

  return {
    patientName: choose(pages, "patientName", true),
    patientAge: choose(pages, "patientAge", true),
    policyNumber: choose(pages, "policyNumber", true),
    hospitalName: choose(pages, "hospitalName"),
    billNumber: choose(pages, "billNumber"),
    admissionDate: choose(pages, "admissionDate"),
    dischargeDate: choose(pages, "dischargeDate"),
    diagnosis: choose(pages, "diagnosis"),
    procedureName: choose(pages, "procedureName"),
    dayCareMentioned: dayCare
      ? { value: true, confidence: 0.95, source: provenance(dayCare.page, dayCare.printed.quote, dayCare.printed.translation) }
      : { value: summary ? false : null, confidence: summary ? 0.85 : 0, source: null },
    statedTotal: statedTotal(bills),
    lineItems: bills
      .flatMap((b) => b.lines)
      .map(({ page, line }, i) => ({
        id: `L${i + 1}`,
        description: line.description,
        category: line.category,
        quantity: line.quantity,
        rate: line.rate,
        billedAmount: line.amount,
        source: provenance(page, line.quote, line.translation),
      })),
    identities: pages.flatMap((page) => {
      const { patientName, patientAge } = page.reading?.fields ?? {};
      const printed = patientName ?? patientAge;
      if (!printed) return [];
      return [
        {
          pageType: page.reading!.pageType,
          name: patientName?.value ?? null,
          age: patientAge?.value ?? null,
          source: provenance(page, printed.quote, printed.translation),
        },
      ];
    }),
  };
}
