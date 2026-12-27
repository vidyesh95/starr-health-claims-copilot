import { adjudicate } from "@starr/rules-engine";
import { describe, expect, it } from "vitest";
import { hindiCases, m7Cases, policyFor, toExtractedClaim, type TypedCase } from "../src/cases.ts";

const run = (c: TypedCase, ruleVersion?: "v1_pre_2027" | "v2_post_2027") =>
  adjudicate({ claim: toExtractedClaim(c), policy: policyFor(c.policyNumber), network: c.network, ruleVersion });

const cases = [...m7Cases(), ...hindiCases()];

describe.each(cases)("$id $label", (c) => {
  it("is internally consistent", () => {
    const policy = policyFor(c.policyNumber);
    expect(c.items.reduce((sum, i) => sum + i.amount, 0)).toBe(c.totalBilled);
    expect(c.items.every((i) => i.quantity * i.rate === i.amount)).toBe(true);
    expect([c.member.name, c.member.sex]).toEqual([policy.memberName, policy.gender]);
    const years = Number(c.admissionDate.slice(0, 4)) - Number(policy.dateOfBirth.slice(0, 4));
    expect(c.member.age).toBe(years - (c.admissionDate.slice(5) < policy.dateOfBirth.slice(5) ? 1 : 0));
  });

  it("matches the hand-computed result under the rules for its admission date", () => {
    const result = run(c);
    expect(result).toMatchObject({
      claimType: c.expected.claim_type,
      payableAmount: c.expected.payable_amount,
      decision: c.expected.decision,
      totalBilled: c.totalBilled,
      fraudSignals: [],
    });
    if (c.expected.clauses) expect(result.clauses).toEqual(expect.arrayContaining(c.expected.clauses));
  });

  it("matches the hand-computed result under the pre-2027 rules", () => {
    const result = run(c, "v1_pre_2027");
    expect(result.payableAmount).toBe(c.before.payable_amount);
    if (c.before.decision) expect(result.decision).toBe(c.before.decision);
    if (c.before.claim_type) expect(result.claimType).toBe(c.before.claim_type);
  });
});

it("has the eight M7 cases with unique bills and hospitals", () => {
  expect(m7Cases()).toHaveLength(8);
  expect(new Set(cases.map((c) => c.billNumber)).size).toBe(cases.length);
  expect(new Set(cases.map((c) => c.hospital)).size).toBe(cases.length);
});

it("puts 31 December 2026 on the old rules and 1 January 2027 on the new ones", () => {
  const cutOff = m7Cases().find((c) => c.id === "M7-G")!;
  expect(run(cutOff).ruleVersion).toBe("v1_pre_2027");
  expect(run({ ...cutOff, admissionDate: "2027-01-01", dischargeDate: "2027-01-01" }).ruleVersion).toBe("v2_post_2027");
});
