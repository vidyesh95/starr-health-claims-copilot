import type { ExtractedClaim, Policy } from "@starr/contracts";
import type { LlmAdapter } from "@starr/llm";
import { PolicyNotFoundError } from "@starr/soap-core";

export const policy: Policy = {
  policyNumber: "P", plan: "smart", memberName: "Asha Rao", age: 40, gender: "F",
  dateOfBirth: "1986-01-01", sumInsured: 500000, firstPolicyStartDate: "2020-01-01",
};

export function extracted(over: { bill?: string; hospital?: string; admission?: string } = {}): ExtractedClaim {
  const source = { fileId: "f", pageNumber: 1, verbatimQuote: "q" };
  const field = <T>(value: T) => ({ value, confidence: 1, source });
  return {
    patientName: field("Asha Rao"), patientAge: field(40), policyNumber: field("P"),
    hospitalName: field(over.hospital ?? "Lotus Hospital"), billNumber: field(over.bill ?? "B-1"),
    admissionDate: field(over.admission ?? "2026-10-01"), dischargeDate: field("2026-10-03"),
    diagnosis: field("Typhoid fever"), procedureName: { value: null, confidence: 0, source: null },
    dayCareMentioned: field(false), statedTotal: field(10500),
    lineItems: [
      { id: "l1", description: "Pharmacy", category: "pharmacy", billedAmount: 10000, source },
      { id: "l2", description: "Admission kit", category: "non_payable", billedAmount: 500, source },
    ],
    identities: [],
  };
}

export function fakeLlm(explanation = "The item is not payable."): LlmAdapter {
  return {
    generateText: async () => { throw new Error("not used"); },
    generateJson: async (request) => {
      const call = { model: request.model, purpose: request.purpose ?? "", inputTokens: 10, outputTokens: 5, costInr: 0.01, latencyMs: 1, ok: true };
      request.onCall?.(call);
      return { value: request.schema.parse({ citations: [{ clause: "5.1", explanation }] }), ...call, calls: [call] };
    },
  };
}

export const fakeCore = {
  getPolicy: async (number: string) => {
    if (number === "MISSING") throw new PolicyNotFoundError("no such policy");
    return policy;
  },
};
