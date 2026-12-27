import type { EvalResult } from "@starr/contracts";
import { describe, expect, it } from "vitest";
import type { EvalItem } from "../src/cases.ts";
import {
  amountStats, fieldMatches, fieldScores, findMisses, fraudFalseAlarms, gates, percentile, type ClaimOutcome,
} from "../src/metrics.ts";
import { staleDatabaseEvidence } from "../src/report.ts";

const fields = {
  patient_name: "Geeta Menon", admission_date: "2026-11-21", discharge_date: "2026-11-27",
  diagnosis: "Dengue fever", total_billed: 51950,
};
const item = (id: string, group: EvalItem["group"] = "gold"): EvalItem => ({
  id, group, policyNumber: "P", files: [], expected: { decision: "approve", payable_amount: 100, fields },
});
const result = (over: Partial<EvalResult> = {}): EvalResult => ({
  decision: "approve", payable_amount: 100, claim_type: "inpatient", fields, fraud_flags: [], ...over,
});
const outcome = (id: string, r?: EvalResult, group?: EvalItem["group"]): ClaimOutcome => ({
  item: item(id, group), claimId: `run-${id}`, result: r, latencyMs: 10,
});

describe("field matching", () => {
  const match = (f: Parameters<typeof fieldMatches>[0], got: object, aliases = {}) =>
    fieldMatches(f, fields, { ...fields, ...got }, aliases);

  it("ignores case, titles and ICD codes but not wrong words", () => {
    expect(match("patient_name", { patient_name: "MRS. GEETA  MENON" })).toBe(true);
    expect(match("patient_name", { patient_name: "Geeta Nair" })).toBe(false);
    expect(match("diagnosis", { diagnosis: "Dengue fever (A90)" })).toBe(true);
    expect(match("diagnosis", { diagnosis: "Fever" })).toBe(false);
    expect(match("total_billed", { total_billed: 51951 })).toBe(true);
    expect(match("total_billed", { total_billed: 51952 })).toBe(false);
    expect(match("admission_date", { admission_date: "2026-11-22" })).toBe(false);
  });

  it("accepts aliases, with or without the nukta", () => {
    expect(match("diagnosis", { diagnosis: "टाइफाइड बुखार" }, { diagnosis: ["टाइफ़ाइड बुख़ार"] })).toBe(true);
  });
});

describe("scores", () => {
  const outcomes = [
    outcome("a", result()),
    outcome("b", result({ payable_amount: 140, decision: "partial", fields: { ...fields, diagnosis: "Malaria" } })),
    outcome("c", result({ fields: { ...fields, diagnosis: "" }, fraud_flags: ["total_mismatch"] })),
    outcome("d"),
  ];

  it("counts wrong, empty and missing values", () => {
    const { diagnosis, patient_name } = fieldScores(outcomes);
    expect(diagnosis).toMatchObject({ tp: 1, fp: 1, fn: 3, precision: 0.5, recall: 0.25 });
    expect(diagnosis.f1).toBeCloseTo(1 / 3);
    expect(patient_name).toMatchObject({ tp: 3, fp: 0, fn: 1, precision: 1, recall: 0.75 });
  });

  it("scores amounts and decisions, counting unanswered claims against accuracy", () => {
    expect(amountStats(outcomes)).toMatchObject({
      total: 4, answered: 3, payableWithin1: 2, decisionsCorrect: 2, decisionAccuracy: 0.5,
    });
    expect(amountStats(outcomes).payableMae).toBeCloseTo(40 / 3);
    expect(amountStats([outcome("x")]).payableMae).toBeNull();
  });

  it("lists misses and fraud false alarms", () => {
    expect(findMisses(outcomes).map((m) => `${m.claim}:${m.what}`)).toEqual([
      "b:decision", "b:payable_amount", "b:diagnosis", "c:diagnosis", "c:fraud_flags", "d:no result",
    ]);
    expect(fraudFalseAlarms(outcomes)).toEqual({ claims: 3, flagged: ["c: total_mismatch"] });
  });

  it("applies the gold gate at all decisions and all but one payable", () => {
    const twenty = (wrong: number) =>
      Array.from({ length: 20 }, (_, i) => outcome(`g${i}`, result(i < wrong ? { payable_amount: 0 } : {})));
    expect(gates(twenty(1)).every((g) => g.passed)).toBe(true);
    expect(gates(twenty(2)).map((g) => g.passed)).toEqual([true, false]);
    expect(gates([outcome("m", result({ payable_amount: 0 }), "m7")])[0]!.passed).toBe(false);
  });
});

it("takes nearest-rank percentiles", () => {
  const values = Array.from({ length: 20 }, (_, i) => 20 - i);
  expect([percentile(values, 50), percentile(values, 95), percentile([], 50)]).toEqual([10, 19, null]);
});

it("tells a stale database from a duplicate within the run", () => {
  const flagged = outcome("M7-A", result({ fraud_flags: ["duplicate_bill"] }), "m7");
  expect(staleDatabaseEvidence([flagged], "run")).toHaveLength(1);
  const stored = (relatedClaimId: string) =>
    new Map([["run-M7-A", { adjudication: { fraudSignals: [{ relatedClaimId }] } } as never]]);
  expect(staleDatabaseEvidence([flagged], "run", stored("old-M7-A"))).toHaveLength(1);
  expect(staleDatabaseEvidence([flagged], "run", stored("run-CLM002"))).toEqual([]);
});
