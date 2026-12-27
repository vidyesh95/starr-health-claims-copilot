import type { ExtractedClaim, LineItem, Policy, Provenance } from "../src/types.ts";

/** One claim as transcribed from its pages; repeated scans of a bill page are already counted once. */
export interface PageFacts {
  hospitalName: string | null;
  billNumber: string | null;
  admissionDate: string | null;
  dischargeDate: string | null;
  diagnosis: string | null;
  procedureName: string | null;
  dayCareMentioned: boolean;
  statedTotal: number | null;
  /** The bill's "Room:" header; it is why a "Room rent" line is categorised as icu. */
  roomHeader?: string;
  lines: {
    file: string;
    page: number;
    description: string;
    category?: LineItem["category"];
    quantity: number | null;
    rate: number | null;
    amount: number;
  }[];
  identities: { file: string; page: number; pageType: string; name: string | null; age: number | null }[];
}

const source = (fileId: string, verbatimQuote = "", pageNumber = 1): Provenance => ({ fileId, pageNumber, verbatimQuote });
const field = <T>(value: T | null) => ({ value, confidence: 1, source: value === null ? null : source("fixture") });

export const makeClaim = (facts: Partial<PageFacts> = {}): ExtractedClaim => ({
  patientName: field(facts.identities?.[0]?.name ?? null),
  patientAge: field(facts.identities?.[0]?.age ?? null),
  policyNumber: field<string>(null),
  hospitalName: field(facts.hospitalName ?? null),
  billNumber: field(facts.billNumber ?? null),
  admissionDate: field(facts.admissionDate === undefined ? "2026-11-01" : facts.admissionDate),
  dischargeDate: field(facts.dischargeDate === undefined ? "2026-11-04" : facts.dischargeDate),
  diagnosis: field(facts.diagnosis === undefined ? "Dengue fever" : facts.diagnosis),
  procedureName: field(facts.procedureName ?? null),
  dayCareMentioned: field(facts.dayCareMentioned ?? false),
  statedTotal: field(facts.statedTotal ?? null),
  lineItems: (facts.lines ?? []).map((l, i) => ({
    id: `line-${i}`,
    description: l.description,
    category: l.category ?? "other",
    quantity: l.quantity,
    rate: l.rate,
    billedAmount: l.amount,
    source: source(l.file, l.description, l.page),
  })),
  identities: (facts.identities ?? []).map((d) => ({
    pageType: d.pageType as ExtractedClaim["identities"][number]["pageType"],
    name: d.name,
    age: d.age,
    source: source(d.file, d.name ?? "", d.page),
  })),
});

export const line = (description: string, amount: number, category: LineItem["category"] = "other", quantity: number | null = null) => ({
  id: description,
  description,
  category,
  quantity,
  billedAmount: amount,
  source: source("fixture", description),
});

export const withLines = (lines: LineItem[], facts: Partial<PageFacts> = {}): ExtractedClaim => ({
  ...makeClaim(facts),
  lineItems: lines,
});

export const makePolicy = (overrides: Partial<Policy> = {}): Policy => ({
  policyNumber: "TEST",
  plan: "smart",
  memberName: "Test Member",
  age: 40,
  gender: "F",
  dateOfBirth: "1986-01-01",
  sumInsured: 500000,
  firstPolicyStartDate: "2020-01-01",
  ...overrides,
});
