import type {
  Adjudication, AuditActor, ClaimStatus, ClauseCitation, Decision, ExtractedClaim, PageType, Policy, RuleVersion,
} from "@starr/contracts";
import { sql } from "drizzle-orm";
import {
  bigserial, boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const claims = pgTable(
  "claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Caller's claim id. Unique, so a re-sent claim maps to the same row. */
    externalId: text("external_id").notNull(),
    policyNumber: text("policy_number").notNull(),
    source: text("source").$type<"eval" | "upload">().notNull(),
    status: text("status").$type<ClaimStatus>().notNull().default("queued"),
    progressStep: text("progress_step").notNull().default("queued"),
    progressPercent: integer("progress_percent").notNull().default(0),
    error: text("error"),
    /** null means unknown; the officer can set it. */
    network: boolean("network"),
    /** Written once at first adjudication and reused on every re-run. */
    ruleVersion: text("rule_version_applied").$type<RuleVersion>(),
    policy: jsonb("policy").$type<Policy>(),
    extracted: jsonb("extracted").$type<ExtractedClaim>(),
    adjudication: jsonb("adjudication").$type<Adjudication>(),
    citations: jsonb("citations").$type<ClauseCitation[]>(),
    /** Normalised hospital|bill number|amount, for cross-claim duplicate checks. */
    billKey: text("bill_key"),
    officerDecision: text("officer_decision").$type<Decision>(),
    officerPayable: integer("officer_payable"),
    officerReason: text("officer_reason"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("claims_external_id_idx").on(t.externalId),
    index("claims_bill_key_idx").on(t.billKey),
    index("claims_status_idx").on(t.status),
  ],
);

export const claimFiles = pgTable(
  "claim_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    claimId: uuid("claim_id").notNull().references(() => claims.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    sourceUrl: text("source_url"),
    fileName: text("file_name").notNull(),
    storageKey: text("storage_key"),
    mimeType: text("mime_type"),
    sha256: text("sha256"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("claim_files_position_idx").on(t.claimId, t.position)],
);

export const claimPages = pgTable(
  "claim_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileId: uuid("file_id").notNull().references(() => claimFiles.id, { onDelete: "cascade" }),
    pageNumber: integer("page_number").notNull(),
    imageKey: text("image_key").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    perceptualHash: text("perceptual_hash"),
    pageType: text("page_type").$type<PageType>(),
    /** Set when this page repeats another page of the same claim and is not counted. */
    duplicateOfPageId: uuid("duplicate_of_page_id"),
    raw: jsonb("raw"),
    ocr: jsonb("ocr"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("claim_pages_number_idx").on(t.fileId, t.pageNumber)],
);

export const llmCalls = pgTable(
  "llm_calls",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    claimId: uuid("claim_id").references(() => claims.id, { onDelete: "cascade" }),
    purpose: text("purpose").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    costInr: numeric("cost_inr", { precision: 12, scale: 6, mode: "number" }).notNull().default(0),
    latencyMs: integer("latency_ms").notNull(),
    ok: boolean("ok").notNull(),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("llm_calls_claim_idx").on(t.claimId)],
);

/** Append-only: a trigger in the migrations rejects UPDATE, DELETE and TRUNCATE. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    // Deliberately no foreign key: history must outlive the claim row.
    claimId: uuid("claim_id").notNull(),
    actor: text("actor").$type<AuditActor>().notNull(),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    durationMs: integer("duration_ms"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_events_claim_idx").on(t.claimId, t.id)],
);

export const soapSubmissions = pgTable(
  "soap_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    claimId: uuid("claim_id").notNull().references(() => claims.id, { onDelete: "cascade" }),
    /** Stable idempotency key: the same decision and amount always reuse it. */
    requestId: text("request_id").notNull(),
    decision: text("decision").$type<Decision>().notNull(),
    payableAmount: integer("payable_amount").notNull(),
    state: text("state").$type<"pending" | "submitted" | "reconciled" | "failed">().notNull().default("pending"),
    referenceNumber: text("reference_number"),
    coreStatus: text("core_status"),
    /** Session tokens are redacted before these are stored. */
    requestXml: text("request_xml"),
    responseXml: text("response_xml"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("soap_submissions_request_idx").on(t.requestId)],
);
