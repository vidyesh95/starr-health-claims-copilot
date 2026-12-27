import { expect, test } from "vitest";
import { evalClaimRequestSchema, evalStatusSchema } from "../src/index.ts";

test("hook request keeps the brief's field names", () => {
  const body = { claim_id: "CLM001", policy_number: "STH2400074", files: ["https://x.test/a.pdf"], network: true };
  expect(evalClaimRequestSchema.parse(body)).toEqual(body);
});

test("hook status carries claim_type and rejects unknown flags", () => {
  const result = {
    decision: "partial", payable_amount: 24000, claim_type: "daycare",
    fields: { patient_name: "A", admission_date: "2027-01-01", discharge_date: "2027-01-01", diagnosis: "Cataract", total_billed: 84500 },
    fraud_flags: ["duplicate_bill"],
  };
  expect(evalStatusSchema.parse({ status: "ready", result })).toEqual({ status: "ready", result });
  expect(evalStatusSchema.safeParse({ status: "ready", result: { ...result, fraud_flags: ["other"] } }).success).toBe(false);
});
