import { LlmError, MODELS, type JsonRequest, type LlmAdapter, type LlmResult } from "@starr/llm";
import { describe, expect, it } from "vitest";
import { isRepeat, type BillPage } from "./bills.ts";
import { extractClaim } from "./index.ts";
import { REREAD_PROMPT, type RawPage } from "./page-schema.ts";
import { datesIn, toReading } from "./reading.ts";

const printed = <T>(value: T, quote = String(value)) => ({ value, quote, translation: null });

const blank: RawPage = {
  page_type: "other",
  printed_page_number: null,
  patient_name: null,
  patient_age: null,
  policy_number: null,
  hospital_name: null,
  bill_number: null,
  bill_date: null,
  admission_date: null,
  discharge_date: null,
  diagnosis: null,
  procedure_name: null,
  day_care: null,
  room_header: null,
  room_rate_per_day: null,
  room_days: null,
  stated_total: null,
  line_items: [],
};

const row = (description: string, amount: number) => ({
  description,
  quantity: null,
  rate: null,
  amount,
  category: "other" as const,
  quote: `${description} ${amount}`,
  translation: null,
});

const bill = (rows: [string, number][], total: number | null, extra: Partial<RawPage> = {}): RawPage => ({
  ...blank,
  page_type: "bill",
  bill_number: printed("B-1"),
  line_items: rows.map(([d, a]) => row(d, a)),
  stated_total: total === null ? null : printed(total),
  ...extra,
});

const summary: RawPage = {
  ...blank,
  page_type: "discharge_summary",
  patient_name: printed("Asha Rao"),
  admission_date: printed("2026-01-02", "DOA: 02/01/2026"),
  discharge_date: printed("2026-01-04", "DOD: 04/01/2026"),
  diagnosis: printed("Fever"),
};

type Answer = RawPage | "unavailable";

/** Page i is the image [i]; `answer` decides what each model reads from it. */
function fakeClaim(pages: number, answer: (page: number, model: string, reread: boolean) => Answer) {
  const requests: { page: number; model: string }[] = [];
  const llm: LlmAdapter = {
    async generateJson<T>(request: JsonRequest<T>): Promise<LlmResult<T>> {
      const page = request.images![0]!.data[0]!;
      requests.push({ page, model: request.model });
      const value = answer(page, request.model, request.prompt === REREAD_PROMPT);
      if (value === "unavailable") throw new LlmError("http", "HTTP 503", 503);
      return { value: value as T, model: request.model, inputTokens: 0, outputTokens: 0, costInr: 0, latencyMs: 0, calls: [] };
    },
    generateText: () => Promise.reject(new Error("unused")),
  };
  const run = () =>
    extractClaim({
      llm,
      files: Array.from({ length: pages }, (_, i) => ({ fileId: `f${i}`, fileName: `f${i}`, bytes: new Uint8Array([i]) })),
      rasterize: async (file) => [{ jpeg: file.bytes, width: 1, height: 1, perceptualHash: "0" }],
      ocr: async () => [],
    });
  return { run, requests };
}

const rows: [string, number][] = [["Room rent", 4000], ["Nursing", 500]];

describe("normalising a page", () => {
  it("reads numeric dates as day/month", () => {
    expect(datesIn("DOA 03/04/2026")).toEqual(["2026-04-03"]);
    expect(datesIn("21 Nov 2026")).toEqual(["2026-11-21"]);
  });

  it("applies policy categories and drops total rows", () => {
    const reading = toReading(bill([["Diet charges for attendant", 400], ["Surgeon fee", 900], ["Total", 1300]], 1300));
    expect(reading.lines.map((l) => l.category)).toEqual(["non_payable", "surgeon"]);
  });
});

describe("room header", () => {
  it("makes a bare room row ICU with its days and rate", async () => {
    const icu = bill([["Room rent", 16000], ["Nursing", 500]], 16500, { room_header: "Room: ICU @ Rs 8,000/day x 2" });
    const { run } = fakeClaim(2, (p) => (p === 0 ? summary : icu));
    const { claim } = await run();
    expect(claim.lineItems[0]).toMatchObject({ category: "icu", quantity: 2, rate: 8000 });
  });
});

describe("repeated pages", () => {
  const page = (raw: RawPage) => ({ reading: toReading(raw), ocr: [] }) as unknown as BillPage;

  it("counts a second scan of the same bill once", async () => {
    const { run } = fakeClaim(3, (p) => (p === 0 ? summary : bill(rows, 4500)));
    const { claim, pages } = await run();
    expect(claim.lineItems).toHaveLength(2);
    expect(claim.statedTotal.value).toBe(4500);
    expect(pages.filter((p) => p.duplicateOf)).toHaveLength(1);
  });

  it("keeps page 2 of a bill and repeated rows within a page", async () => {
    const { run } = fakeClaim(3, (p) =>
      p === 0 ? summary : p === 1 ? bill([["Dressing", 100], ["Dressing", 100]], null) : bill([["Pharmacy", 300]], 500),
    );
    const { claim } = await run();
    expect(claim.lineItems.map((l) => l.billedAmount)).toEqual([100, 100, 300]);
    expect(claim.statedTotal.value).toBe(500);
  });

  it("keeps identical pages when the printed total needs both", () => {
    expect(isRepeat(page(bill(rows, null)), page(bill(rows, 9000)))).toBeNull();
    expect(isRepeat(page(bill(rows, 4500)), page(bill(rows, 4500)))).toEqual({ identical: true });
  });
});

describe("merge", () => {
  it("takes dates from the summary, total from the bill, and keeps every identity", async () => {
    const { run } = fakeClaim(2, (p) =>
      p === 0
        ? bill(rows, 4500, { patient_name: printed("Mrs. Asha Rao"), admission_date: printed("2026-01-02") })
        : summary,
    );
    const { claim } = await run();
    expect(claim.patientName.value).toBe("Asha Rao");
    expect(claim.admissionDate.source?.fileId).toBe("f1");
    expect(claim.statedTotal.source?.fileId).toBe("f0");
    expect(claim.identities.map((i) => i.pageType)).toEqual(["bill", "discharge_summary"]);
    expect(claim.dayCareMentioned.value).toBe(false);
  });
});

describe("verification", () => {
  it("corrects a misread once a stronger model reads it", async () => {
    const { run, requests } = fakeClaim(2, (p, model) =>
      p === 0 ? summary : bill(model === MODELS.fast ? [["Room rent", 4000], ["Nursing", 800]] : rows, 4500),
    );
    const { claim, warnings } = await run();
    expect(claim.lineItems.map((l) => l.billedAmount)).toEqual([4000, 500]);
    expect(requests.map((r) => r.model)).toContain(MODELS.escalation);
    expect(warnings.map((w) => w.code)).not.toContain("total_mismatch");
  });

  it("keeps a mismatch that survives, re-reading with the fast model when escalation is down", async () => {
    const { run, requests } = fakeClaim(2, (p, model) =>
      model !== MODELS.fast ? "unavailable" : p === 0 ? summary : bill(rows, 9500),
    );
    const { claim, warnings } = await run();
    expect(claim.statedTotal.value).toBe(9500);
    expect(claim.lineItems.map((l) => l.billedAmount)).toEqual([4000, 500]);
    expect(requests.map((r) => r.model).slice(2)).toEqual([MODELS.escalation, MODELS.backup, MODELS.fast]);
    expect(warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["escalation_unavailable", "total_mismatch"]));
  });
});
