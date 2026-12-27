import type { EvalResult } from "@starr/contracts";
import type { EvalItem, ExpectedFields } from "./cases.ts";

export const FIELDS = ["patient_name", "admission_date", "discharge_date", "diagnosis", "total_billed"] as const;
export type Field = (typeof FIELDS)[number];

export interface ClaimOutcome {
  item: EvalItem;
  claimId: string;
  /** Absent when the claim failed or timed out. */
  result?: EvalResult;
  error?: string;
  latencyMs: number;
}

export interface Miss {
  claim: string;
  what: string;
  expected: string;
  got: string;
}

const TITLES = /^(mr|mrs|ms|miss|dr|shri|sri|smt|kumari|master|baby|श्री|श्रीमती)$/u;

/** Words with case, punctuation and Devanagari nukta variants removed. */
export const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\u093c/g, "")
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

const nameKey = (name: string) => words(name).filter((w) => !TITLES.test(w)).join(" ");

export function fieldMatches(
  field: Field,
  expected: ExpectedFields,
  got: ExpectedFields,
  aliases: { patient_name?: string[]; diagnosis?: string[] } = {},
): boolean {
  switch (field) {
    case "total_billed":
      return Math.abs(expected.total_billed - got.total_billed) <= 1;
    case "patient_name":
      return [expected.patient_name, ...(aliases.patient_name ?? [])].some((n) => nameKey(n) === nameKey(got.patient_name));
    case "diagnosis": {
      // Every expected word must be there; ICD codes and extra detail are allowed.
      const have = new Set(words(got.diagnosis));
      return [expected.diagnosis, ...(aliases.diagnosis ?? [])].some((d) => words(d).every((w) => have.has(w)));
    }
    default:
      return expected[field] === got[field];
  }
}

export interface Score {
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
}

const ratio = (a: number, b: number) => (b ? a / b : 0);

/**
 * A right value is a true positive; a wrong value is both a false positive and a
 * false negative; an empty value or a claim without a result is a false negative.
 */
export function fieldScores(outcomes: ClaimOutcome[]): Record<Field, Score> {
  return Object.fromEntries(
    FIELDS.map((field) => {
      let tp = 0;
      let fp = 0;
      let fn = 0;
      for (const { item, result } of outcomes) {
        if (!item.expected) continue;
        const got = result?.fields;
        if (got && got[field] !== "" && fieldMatches(field, item.expected.fields, got, item.expected.aliases)) tp++;
        else {
          fn++;
          if (got && got[field] !== "") fp++;
        }
      }
      const precision = ratio(tp, tp + fp);
      const recall = ratio(tp, tp + fn);
      return [field, { tp, fp, fn, precision, recall, f1: ratio(2 * precision * recall, precision + recall) }];
    }),
  ) as Record<Field, Score>;
}

export const withinRupee = (a: number, b: number) => Math.abs(a - b) <= 1;

export function amountStats(outcomes: ClaimOutcome[]) {
  const labelled = outcomes.filter((o) => o.item.expected);
  const errors = labelled.flatMap((o) =>
    o.result ? [Math.abs(o.result.payable_amount - o.item.expected!.payable_amount)] : [],
  );
  const within = errors.filter((e) => e <= 1).length;
  const correct = labelled.filter((o) => o.result?.decision === o.item.expected!.decision).length;
  return {
    total: labelled.length,
    answered: errors.length,
    /** Over answered claims; null when there are none. */
    payableMae: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
    payableWithin1: within,
    decisionsCorrect: correct,
    decisionAccuracy: ratio(correct, labelled.length),
  };
}

/** Flags raised on gold claims that gold does not send to an officer. */
export function fraudFalseAlarms(outcomes: ClaimOutcome[]) {
  const clean = outcomes.filter((o) => o.item.group === "gold" && o.item.expected!.decision !== "query" && o.result);
  const flagged = clean.filter((o) => o.result!.fraud_flags.length > 0);
  return { claims: clean.length, flagged: flagged.map((o) => `${o.item.id}: ${o.result!.fraud_flags.join(", ")}`) };
}

export function findMisses(outcomes: ClaimOutcome[]): Miss[] {
  return outcomes.flatMap(({ item, result, error }) => {
    const miss = (what: string, expected: unknown, got: unknown): Miss => ({
      claim: item.id, what, expected: String(expected), got: String(got),
    });
    if (!result) return [miss("no result", item.expected?.decision ?? "a result", error ?? "unknown error")];
    const expected = item.expected;
    if (!expected) return [];
    const misses: Miss[] = [];
    if (result.decision !== expected.decision) misses.push(miss("decision", expected.decision, result.decision));
    if (!withinRupee(result.payable_amount, expected.payable_amount))
      misses.push(miss("payable_amount", expected.payable_amount, result.payable_amount));
    if (expected.claim_type && result.claim_type !== expected.claim_type)
      misses.push(miss("claim_type", expected.claim_type, result.claim_type));
    for (const field of FIELDS)
      if (!fieldMatches(field, expected.fields, result.fields, expected.aliases))
        misses.push(miss(field, expected.fields[field], result.fields[field] || "(empty)"));
    if (result.fraud_flags.length && expected.decision !== "query")
      misses.push(miss("fraud_flags", "none", result.fraud_flags.join(", ")));
    return misses;
  });
}

/** Nearest-rank percentile; null for no samples. */
export function percentile(values: number[], p: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
}

export const passesCase = ({ item, result }: ClaimOutcome) =>
  !!item.expected &&
  !!result &&
  result.decision === item.expected.decision &&
  withinRupee(result.payable_amount, item.expected.payable_amount) &&
  (!item.expected.claim_type || result.claim_type === item.expected.claim_type);

export interface Gate {
  name: string;
  passed: boolean;
  detail: string;
}

/** Gold: every decision and all but one payable (20/20 and 19+). M7: every case. */
export function gates(outcomes: ClaimOutcome[]): Gate[] {
  const out: Gate[] = [];
  const gold = outcomes.filter((o) => o.item.group === "gold");
  if (gold.length) {
    const s = amountStats(gold);
    out.push(
      { name: "gold decisions", passed: s.decisionsCorrect === s.total, detail: `${s.decisionsCorrect}/${s.total} (need all)` },
      {
        name: "gold payables within INR 1",
        passed: s.payableWithin1 >= s.total - 1,
        detail: `${s.payableWithin1}/${s.total} (need ${s.total - 1})`,
      },
    );
  }
  const m7 = outcomes.filter((o) => o.item.group === "m7");
  if (m7.length) {
    const ok = m7.filter(passesCase).length;
    out.push({ name: "m7 cases", passed: ok === m7.length, detail: `${ok}/${m7.length} (need all)` });
  }
  return out;
}
