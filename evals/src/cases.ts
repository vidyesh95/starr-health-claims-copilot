import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ClaimType, Decision, ExtractedClaim, LineCategory, Policy, Provenance } from "@starr/contracts";

export const EVALS_DIR = fileURLToPath(new URL("..", import.meta.url));
export const DATASET_DIR = fileURLToPath(new URL("../../assets/dataset/1797832538736-starr_claims_v1/", import.meta.url));

export interface TypedItem {
  description: string;
  category: LineCategory;
  quantity: number;
  rate: number;
  amount: number;
}

export interface Outcome {
  claim_type?: ClaimType;
  payable_amount: number;
  decision?: Decision;
  clauses?: string[];
}

/** A case typed in by hand, from which documents are drawn. */
export interface TypedCase {
  id: string;
  label: string;
  policyNumber: string;
  network: boolean;
  member: { name: string; sex: string; age: number };
  hospital: string;
  city: string;
  billNumber: string;
  admissionDate: string;
  dischargeDate: string;
  diagnosis: string;
  procedure: string;
  dayCareMentioned: boolean;
  roomHeader: string;
  course: string[];
  totalBilled: number;
  items: TypedItem[];
  aliases?: { patient_name?: string[]; diagnosis?: string[] };
  expected: Outcome & { claim_type: ClaimType; decision: Decision };
  /** What the pre-2027 rules give, as far as it was computed by hand. */
  before: Outcome;
}

export interface ExpectedFields {
  patient_name: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  total_billed: number;
}

export interface EvalItem {
  id: string;
  group: "gold" | "unlabelled" | "m7" | "hindi";
  policyNumber: string;
  network?: boolean;
  /** Paths below the file server root. */
  files: string[];
  expected?: {
    decision: Decision;
    payable_amount: number;
    claim_type?: ClaimType;
    fields: ExpectedFields;
    aliases?: TypedCase["aliases"];
  };
  typed?: TypedCase;
}

export const SETS = ["gold", "m7", "hindi", "all60", "all"] as const;
export type SetName = (typeof SETS)[number];

const readJson = <T>(path: string | URL): T => JSON.parse(readFileSync(path, "utf8")) as T;

export const m7Cases = () => readJson<TypedCase[]>(new URL("../cases/m7.json", import.meta.url));
export const hindiCases = () => readJson<TypedCase[]>(new URL("../cases/hindi/case.json", import.meta.url));

export const documentNames = (group: "m7" | "hindi") =>
  group === "m7"
    ? ["bill.jpg", "discharge_summary.jpg", "id_card.jpg"]
    : ["prescription.jpg", "discharge_note.jpg", "bill.jpg", "id_card.jpg"];

/** File server layout: URL prefix -> directory. */
export const FILE_ROOTS: Record<string, string> = {
  dataset: DATASET_DIR,
  cases: fileURLToPath(new URL("../cases/", import.meta.url)),
};

const typedItem = (group: "m7" | "hindi") => (c: TypedCase): EvalItem => ({
  id: c.id,
  group,
  policyNumber: c.policyNumber,
  network: c.network,
  files: documentNames(group).map((f) => (group === "m7" ? `cases/files/${c.id}/${f}` : `cases/hindi/${f}`)),
  expected: {
    decision: c.expected.decision,
    payable_amount: c.expected.payable_amount,
    claim_type: c.expected.claim_type,
    fields: {
      patient_name: c.member.name,
      admission_date: c.admissionDate,
      discharge_date: c.dischargeDate,
      diagnosis: c.diagnosis,
      total_billed: c.totalBilled,
    },
    aliases: c.aliases,
  },
  typed: c,
});

/** Dataset claims in dataset order; the first `limit` of them. */
function datasetItems(limit: number): EvalItem[] {
  let index: { claim_id: string; policy_number: string; files: string[] }[];
  let gold: (ExpectedFields & { claim_id: string; decision: Decision; payable_amount: number })[];
  try {
    index = readJson(`${DATASET_DIR}claims_index.json`);
    gold = readJson(`${DATASET_DIR}gold_set_20.json`);
  } catch (error) {
    throw new Error(`Dataset not found in ${DATASET_DIR}; run scripts/fetch-dataset.sh`, { cause: error });
  }
  const byId = new Map(gold.map((g) => [g.claim_id, g]));
  return index
    .filter((c) => limit >= 60 || byId.has(c.claim_id))
    .map((c) => {
      const g = byId.get(c.claim_id);
      return {
        id: c.claim_id,
        group: g ? "gold" : "unlabelled",
        policyNumber: c.policy_number,
        files: c.files.map((f) => `dataset/claims/${c.claim_id}/${f}`),
        ...(g && {
          expected: {
            decision: g.decision,
            payable_amount: g.payable_amount,
            fields: {
              patient_name: g.patient_name,
              admission_date: g.admission_date,
              discharge_date: g.discharge_date,
              diagnosis: g.diagnosis,
              total_billed: g.total_billed,
            },
          },
        }),
      };
    });
}

export function loadItems(set: SetName): EvalItem[] {
  const m7 = () => m7Cases().map(typedItem("m7"));
  const hindi = () => hindiCases().map(typedItem("hindi"));
  switch (set) {
    case "gold":
      return datasetItems(20);
    case "all60":
      return datasetItems(60);
    case "m7":
      return m7();
    case "hindi":
      return hindi();
    case "all":
      return [...datasetItems(60), ...m7(), ...hindi()];
  }
}

/** Member records, shared with the rules-engine fixtures. */
export function policyFor(policyNumber: string): Policy {
  const all = readJson<Record<string, Policy>>(
    new URL("../../packages/rules-engine/test/fixtures/policies.json", import.meta.url),
  );
  const policy = Object.values(all).find((p) => p.policyNumber === policyNumber);
  if (!policy) throw new Error(`No fixture policy ${policyNumber}`);
  return policy;
}

/** What a perfect extractor would return for a typed case. */
export function toExtractedClaim(c: TypedCase): ExtractedClaim {
  const source = (fileId: string, verbatimQuote: string): Provenance => ({ fileId, pageNumber: 1, verbatimQuote });
  const field = <T>(value: T) => ({ value, confidence: 1, source: source("typed", String(value)) });
  return {
    patientName: field(c.member.name),
    patientAge: field(c.member.age),
    policyNumber: field(c.policyNumber),
    hospitalName: field(c.hospital),
    billNumber: field(c.billNumber),
    admissionDate: field(c.admissionDate),
    dischargeDate: field(c.dischargeDate),
    diagnosis: field(c.diagnosis),
    procedureName: field(c.procedure),
    dayCareMentioned: field(c.dayCareMentioned),
    statedTotal: field(c.totalBilled),
    lineItems: c.items.map((item, i) => ({
      id: `L${i + 1}`,
      description: item.description,
      category: item.category,
      quantity: item.quantity,
      rate: item.rate,
      billedAmount: item.amount,
      source: source("bill", item.description),
    })),
    identities: (["bill", "discharge_summary", "id_card"] as const).map((pageType) => ({
      pageType,
      name: c.member.name,
      age: c.member.age,
      source: source(pageType, c.member.name),
    })),
  };
}
