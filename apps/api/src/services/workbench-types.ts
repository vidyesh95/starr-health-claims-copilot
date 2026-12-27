/** Response shapes of /api/workbench, shared with apps/web as types only. */
import type {
  Adjudication,
  AuditActor,
  ClaimStatus,
  ClaimType,
  ClauseCitation,
  Decision,
  ExtractedClaim,
  PageType,
  Plan,
  Policy,
  RuleVersion,
} from "@starr/contracts";

export interface ClaimSummary {
  id: string;
  externalId: string;
  policyNumber: string;
  source: "eval" | "upload";
  status: ClaimStatus;
  progressStep: string;
  progressPercent: number;
  error: string | null;
  patientName: string | null;
  hospitalName: string | null;
  claimType: ClaimType | null;
  network: boolean | null;
  ruleVersion: RuleVersion | null;
  systemDecision: Decision | null;
  officerDecision: Decision | null;
  totalBilled: number | null;
  payableAmount: number | null;
  officerPayable: number | null;
  fraudCount: number;
  createdAt: string;
  decidedAt: string | null;
}

export interface ClaimList {
  claims: ClaimSummary[];
  total: number;
}

export interface Metrics {
  medianTurnaroundSeconds: number | null;
  medianProcessingSeconds: number | null;
  baselineSeconds: number;
  decided: number;
  pending: number;
  fraudClaims: number;
  averageCostInr: number | null;
}

export interface PageInfo {
  id: string;
  fileId: string;
  fileName: string;
  pageNumber: number;
  pageType: PageType | null;
  width: number;
  height: number;
  duplicate: boolean;
}

export interface AuditEntry {
  id: number;
  actor: AuditActor;
  actorName: string | null;
  action: string;
  detail: Record<string, unknown>;
  durationMs: number | null;
  createdAt: string;
}

export interface Submission {
  id: string;
  decision: Decision;
  payableAmount: number;
  state: "pending" | "submitted" | "reconciled" | "failed";
  referenceNumber: string | null;
  coreStatus: string | null;
  attempts: number;
  error: string | null;
  requestXml: string | null;
  responseXml: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RelatedClaim {
  id: string;
  externalId: string;
  patientName: string | null;
  extracted: ExtractedClaim | null;
  pages: PageInfo[];
}

export interface ClaimDetail {
  claim: ClaimSummary & {
    officerReason: string | null;
    updatedAt: string;
    readyAt: string | null;
  };
  files: { id: string; fileName: string }[];
  pages: PageInfo[];
  policy: Policy | null;
  plan: Plan | null;
  /** Policy wording for the claim's plan, keyed by clause number. */
  clauses: Record<string, string>;
  extracted: ExtractedClaim | null;
  adjudication: Adjudication | null;
  citations: ClauseCitation[];
  audit: AuditEntry[];
  submissions: Submission[];
  related: RelatedClaim[];
  /** A push or reconcile to the core system is running now. */
  coreBusy: "push" | "reconcile" | null;
  coreError: string | null;
}

export interface ChatCitation {
  marker: string;
  kind: "page" | "clause";
  /** Present for page citations. */
  fileId?: string;
  pageNumber?: number;
  /** Present for clause citations. */
  clause?: string;
}

export interface ChatAnswer {
  answer: string;
  found: boolean;
  citations: ChatCitation[];
}
