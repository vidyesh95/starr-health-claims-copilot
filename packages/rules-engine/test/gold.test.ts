import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adjudicate } from "../src/index.ts";
import type { Policy } from "../src/types.ts";
import { makeClaim, type PageFacts } from "./helpers.ts";

const load = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as T;

const claims = load<Record<string, PageFacts>>("./fixtures/claims.json");
const policies = load<Record<string, Policy>>("./fixtures/policies.json");
const gold = load<
  { claim_id: string; decision: string; payable_amount: number; total_billed: number; policy_clauses: string[] }[]
>("../../../assets/dataset/1797832538736-starr_claims_v1/gold_set_20.json");

describe("gold set", () => {
  it.each(gold)("$claim_id", (expected) => {
    const result = adjudicate({
      claim: makeClaim(claims[expected.claim_id]),
      policy: policies[expected.claim_id]!,
      network: null,
    });
    expect({
      total_billed: result.totalBilled,
      payable_amount: result.payableAmount,
      decision: result.decision,
      policy_clauses: result.clauses,
    }).toEqual({
      total_billed: expected.total_billed,
      payable_amount: expected.payable_amount,
      decision: expected.decision,
      policy_clauses: expected.policy_clauses,
    });
  });
});

it("CLM016 takes its discharge date from the one billed room day", () => {
  const result = adjudicate({ claim: makeClaim(claims["CLM016"]), policy: policies["CLM016"]!, network: null });
  expect(result.effectiveDischargeDate).toBe("2026-10-17");
});
