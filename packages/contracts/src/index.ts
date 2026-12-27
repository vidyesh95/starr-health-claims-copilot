import { z } from "zod";

/** Money is whole rupees after rounding; raw bill amounts may carry paise. */
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---------- Hook contract: fixed by the brief, do not change ----------
export const decisionSchema = z.enum(["approve", "partial", "reject", "query"]);
export const fraudFlagSchema = z.enum([
  "duplicate_bill",
  "impossible_dates",
  "total_mismatch",
  "name_age_mismatch",
]);
export const claimStatusSchema = z.enum(["queued", "processing", "ready", "failed"]);
export const claimTypeSchema = z.enum(["inpatient", "daycare"]);

export const evalClaimRequestSchema = z.object({
  claim_id: z.string().min(1).max(128),
  policy_number: z.string().min(1).max(64),
  files: z.array(z.string().min(1)).min(1).max(100),
  // The original hook always sends it; tolerate absence and treat it as unknown.
  network: z.boolean().optional(),
});
export const evalClaimAcceptedSchema = z.object({ status_url: z.string() });
export const evalResultSchema = z.object({
  decision: decisionSchema,
  payable_amount: z.number(),
  claim_type: claimTypeSchema,
  fields: z.object({
    patient_name: z.string(),
    admission_date: z.string(),
    discharge_date: z.string(),
    diagnosis: z.string(),
    total_billed: z.number(),
  }),
  fraud_flags: z.array(fraudFlagSchema),
});
export const evalStatusSchema = z.object({
  status: claimStatusSchema,
  result: evalResultSchema.optional(),
});

// ---------- Extraction ----------
export const pageTypeSchema = z.enum([
  "bill",
  "discharge_summary",
  "prescription",
  "id_card",
  "lab_report",
  "other",
]);

/** Normalised 0..1 page coordinates, origin top-left. */
export const bboxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

export const provenanceSchema = z.object({
  fileId: z.string(),
  /** 1-based page number inside the file. */
  pageNumber: z.number().int().positive(),
  verbatimQuote: z.string(),
  /** English translation when the source is not English. */
  translation: z.string().nullish(),
  bbox: bboxSchema.nullish(),
});

export const lineCategorySchema = z.enum([
  "room",
  "icu",
  "nursing",
  "doctor_visit",
  "surgeon",
  "anaesthetist",
  "ot",
  "pharmacy",
  "implant",
  "consumable",
  "diagnostic",
  "non_payable",
  "other",
]);

export const lineItemSchema = z.object({
  id: z.string(),
  description: z.string(),
  category: lineCategorySchema,
  quantity: z.number().nullish(),
  rate: z.number().nullish(),
  billedAmount: z.number(),
  source: provenanceSchema,
});

export const extractedField = <T extends z.ZodType>(value: T) =>
  z.object({
    value: value.nullable(),
    confidence: z.number().min(0).max(1),
    source: provenanceSchema.nullable(),
  });

/** Identity as printed on one document, kept apart so documents can be compared. */
export const documentIdentitySchema = z.object({
  pageType: pageTypeSchema,
  name: z.string().nullable(),
  age: z.number().nullable(),
  source: provenanceSchema,
});

export const extractedClaimSchema = z.object({
  patientName: extractedField(z.string()),
  patientAge: extractedField(z.number()),
  policyNumber: extractedField(z.string()),
  hospitalName: extractedField(z.string()),
  billNumber: extractedField(z.string()),
  admissionDate: extractedField(isoDate),
  /** As printed, even when impossible. */
  dischargeDate: extractedField(isoDate),
  diagnosis: extractedField(z.string()),
  procedureName: extractedField(z.string()),
  /** Discharge summary says "day care" or "day-care". */
  dayCareMentioned: extractedField(z.boolean()),
  statedTotal: extractedField(z.number()),
  lineItems: z.array(lineItemSchema),
  identities: z.array(documentIdentitySchema),
});

// ---------- Policy (from SOAP GetPolicy) ----------
export const planSchema = z.enum(["smart", "family", "senior"]);
export const policySchema = z.object({
  policyNumber: z.string(),
  plan: planSchema,
  memberName: z.string(),
  age: z.number(),
  gender: z.string(),
  dateOfBirth: isoDate,
  sumInsured: z.number(),
  firstPolicyStartDate: isoDate,
});

// ---------- Adjudication ----------
export const ruleVersionSchema = z.enum(["v1_pre_2027", "v2_post_2027"]);
export const deductionCodeSchema = z.enum([
  "none",
  "non_payable_item",
  "room_rent_cap",
  "proportionate_deduction",
  "waiting_period",
]);
export const adjudicatedLineSchema = z.object({
  lineItemId: z.string(),
  billedAmount: z.number(),
  payableAmount: z.number(),
  deductionAmount: z.number(),
  deductionCode: deductionCodeSchema,
  clause: z.string(),
  reason: z.string(),
});
/** Claim-level steps after the lines: sub-limit, sum insured, co-pay. */
export const waterfallStepSchema = z.object({
  label: z.string(),
  amount: z.number(),
  balance: z.number(),
  clause: z.string().nullable(),
});
export const fraudSignalSchema = z.object({
  flag: fraudFlagSchema,
  message: z.string(),
  evidence: z.array(provenanceSchema),
  relatedClaimId: z.string().nullish(),
});
export const adjudicationSchema = z.object({
  ruleVersion: ruleVersionSchema,
  claimType: claimTypeSchema,
  network: z.boolean().nullable(),
  decision: decisionSchema,
  totalBilled: z.number(),
  payableAmount: z.number(),
  copayPercent: z.number(),
  effectiveDischargeDate: isoDate.nullable(),
  lines: z.array(adjudicatedLineSchema),
  waterfall: z.array(waterfallStepSchema),
  clauses: z.array(z.string()),
  reasons: z.array(z.string()),
  fraudSignals: z.array(fraudSignalSchema),
});
/** LLM wording attached after the numbers are fixed. */
export const clauseCitationSchema = z.object({
  clause: z.string(),
  policyQuote: z.string(),
  explanation: z.string(),
});

// ---------- Audit and jobs ----------
export const auditActorSchema = z.enum(["system", "llm", "officer", "soap"]);
export const processClaimJobSchema = z.object({ claimId: z.string() });
export const PROCESS_CLAIM_QUEUE = "process-claim";

export type Decision = z.infer<typeof decisionSchema>;
export type FraudFlag = z.infer<typeof fraudFlagSchema>;
export type ClaimStatus = z.infer<typeof claimStatusSchema>;
export type ClaimType = z.infer<typeof claimTypeSchema>;
export type EvalClaimRequest = z.infer<typeof evalClaimRequestSchema>;
export type EvalResult = z.infer<typeof evalResultSchema>;
export type EvalStatus = z.infer<typeof evalStatusSchema>;
export type PageType = z.infer<typeof pageTypeSchema>;
export type Bbox = z.infer<typeof bboxSchema>;
export type Provenance = z.infer<typeof provenanceSchema>;
export type LineCategory = z.infer<typeof lineCategorySchema>;
export type LineItem = z.infer<typeof lineItemSchema>;
export type ExtractedClaim = z.infer<typeof extractedClaimSchema>;
export type DocumentIdentity = z.infer<typeof documentIdentitySchema>;
export type Plan = z.infer<typeof planSchema>;
export type Policy = z.infer<typeof policySchema>;
export type RuleVersion = z.infer<typeof ruleVersionSchema>;
export type DeductionCode = z.infer<typeof deductionCodeSchema>;
export type AdjudicatedLine = z.infer<typeof adjudicatedLineSchema>;
export type WaterfallStep = z.infer<typeof waterfallStepSchema>;
export type FraudSignal = z.infer<typeof fraudSignalSchema>;
export type Adjudication = z.infer<typeof adjudicationSchema>;
export type ClauseCitation = z.infer<typeof clauseCitationSchema>;
export type AuditActor = z.infer<typeof auditActorSchema>;
export type ProcessClaimJob = z.infer<typeof processClaimJobSchema>;
