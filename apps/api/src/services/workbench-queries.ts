import { type Plan, ruleVersionSchema, claimStatusSchema, claimTypeSchema, decisionSchema } from "@starr/contracts";
import { auditEvents, claimFiles, claimPages, claims, type Db, soapSubmissions } from "@starr/db";
import { policyClauses } from "@starr/rules-engine";
import { and, asc, count, desc, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { ClaimDetail, ClaimList, ClaimSummary, Metrics, PageInfo, RelatedClaim } from "./workbench-types.ts";

const BASELINE_SECONDS = 4 * 24 * 60 * 60;
const LIST_LIMIT = 500;

export const listFiltersSchema = z.object({
  status: claimStatusSchema.optional(),
  decision: decisionSchema.optional(),
  claimType: claimTypeSchema.optional(),
  network: z.enum(["yes", "no", "unknown"]).optional(),
  ruleVersion: ruleVersionSchema.optional(),
  fraud: z.enum(["yes", "no"]).optional(),
  q: z.string().max(100).optional(),
});
export type ListFilters = z.infer<typeof listFiltersSchema>;

const fraudCount = sql<number>`coalesce(jsonb_array_length(${claims.adjudication}->'fraudSignals'), 0)`;

const summaryColumns = {
  id: claims.id,
  externalId: claims.externalId,
  policyNumber: claims.policyNumber,
  source: claims.source,
  status: claims.status,
  progressStep: claims.progressStep,
  progressPercent: claims.progressPercent,
  error: claims.error,
  patientName: sql<string | null>`${claims.extracted}->'patientName'->>'value'`,
  hospitalName: sql<string | null>`${claims.extracted}->'hospitalName'->>'value'`,
  claimType: sql<ClaimSummary["claimType"]>`${claims.adjudication}->>'claimType'`,
  network: claims.network,
  ruleVersion: claims.ruleVersion,
  adjudicatedVersion: sql<ClaimSummary["ruleVersion"]>`${claims.adjudication}->>'ruleVersion'`,
  systemDecision: sql<ClaimSummary["systemDecision"]>`${claims.adjudication}->>'decision'`,
  officerDecision: claims.officerDecision,
  totalBilled: sql<number | null>`(${claims.adjudication}->>'totalBilled')::float8`,
  payableAmount: sql<number | null>`(${claims.adjudication}->>'payableAmount')::float8`,
  officerPayable: claims.officerPayable,
  fraudCount,
  createdAt: claims.createdAt,
  decidedAt: claims.decidedAt,
};

type SummaryRow = Omit<ClaimSummary, "createdAt" | "decidedAt"> & {
  adjudicatedVersion: ClaimSummary["ruleVersion"];
  createdAt: Date;
  decidedAt: Date | null;
};

function toSummary({ adjudicatedVersion, createdAt, decidedAt, ...row }: SummaryRow): ClaimSummary {
  return {
    ...row,
    ruleVersion: row.ruleVersion ?? adjudicatedVersion,
    createdAt: createdAt.toISOString(),
    decidedAt: decidedAt?.toISOString() ?? null,
  };
}

export async function listClaims(db: Db, filters: ListFilters): Promise<ClaimList> {
  const where: (SQL | undefined)[] = [];
  const { status, decision, claimType, network, ruleVersion, fraud, q } = filters;
  if (status) where.push(eq(claims.status, status));
  if (decision) where.push(sql`coalesce(${claims.officerDecision}, ${claims.adjudication}->>'decision') = ${decision}`);
  if (claimType) where.push(sql`${claims.adjudication}->>'claimType' = ${claimType}`);
  if (network) where.push(network === "unknown" ? sql`${claims.network} is null` : eq(claims.network, network === "yes"));
  if (ruleVersion) {
    where.push(sql`coalesce(${claims.ruleVersion}, ${claims.adjudication}->>'ruleVersion') = ${ruleVersion}`);
  }
  if (fraud) where.push(fraud === "yes" ? sql`${fraudCount} > 0` : sql`${fraudCount} = 0`);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push(
      or(
        sql`${claims.externalId} ilike ${like}`,
        sql`${claims.policyNumber} ilike ${like}`,
        sql`${claims.extracted}->'patientName'->>'value' ilike ${like}`,
        sql`${claims.extracted}->'hospitalName'->>'value' ilike ${like}`,
      ),
    );
  }
  const condition = and(...where);
  const rows = await db.select(summaryColumns).from(claims).where(condition).orderBy(desc(claims.createdAt)).limit(LIST_LIMIT);
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(claims).where(condition);
  return { claims: rows.map((row) => toSummary(row as SummaryRow)), total };
}

export async function getMetrics(db: Db): Promise<Metrics> {
  const { rows } = await db.execute(sql`
    select
      (select percentile_cont(0.5) within group (order by extract(epoch from decided_at - created_at))
         from claims where decided_at is not null) as "medianTurnaroundSeconds",
      (select percentile_cont(0.5) within group (order by extract(epoch from ready_at - created_at))
         from claims where ready_at is not null) as "medianProcessingSeconds",
      (select count(*) from claims where decided_at is not null) as decided,
      (select count(*) from claims where decided_at is null and status <> 'failed') as pending,
      (select count(*) from claims
         where coalesce(jsonb_array_length(adjudication->'fraudSignals'), 0) > 0) as "fraudClaims",
      (select sum(cost_inr) / nullif(count(distinct claim_id), 0)
         from llm_calls where claim_id is not null) as "averageCostInr"
  `);
  const row = rows[0] as Record<string, unknown>;
  const number = (key: string) => (row[key] == null ? null : Number(row[key]));
  return {
    medianTurnaroundSeconds: number("medianTurnaroundSeconds"),
    medianProcessingSeconds: number("medianProcessingSeconds"),
    baselineSeconds: BASELINE_SECONDS,
    decided: number("decided") ?? 0,
    pending: number("pending") ?? 0,
    fraudClaims: number("fraudClaims") ?? 0,
    averageCostInr: number("averageCostInr"),
  };
}

export async function getPages(db: Db, claimId: string): Promise<PageInfo[]> {
  const rows = await db
    .select({
      id: claimPages.id,
      fileId: claimPages.fileId,
      fileName: claimFiles.fileName,
      pageNumber: claimPages.pageNumber,
      pageType: claimPages.pageType,
      width: claimPages.width,
      height: claimPages.height,
      duplicateOf: claimPages.duplicateOfPageId,
    })
    .from(claimPages)
    .innerJoin(claimFiles, eq(claimPages.fileId, claimFiles.id))
    .where(eq(claimFiles.claimId, claimId))
    .orderBy(asc(claimFiles.position), asc(claimPages.pageNumber));
  return rows.map(({ duplicateOf, ...page }) => ({ ...page, duplicate: duplicateOf !== null }));
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** Claims named by fraud signals; the reference may be a row id or the caller's claim id. */
async function getRelated(db: Db, claimId: string, references: string[]): Promise<RelatedClaim[]> {
  if (!references.length) return [];
  const ids = references.filter(isUuid);
  const rows = await db
    .select({ id: claims.id, externalId: claims.externalId, extracted: claims.extracted })
    .from(claims)
    .where(or(inArray(claims.externalId, references), ids.length ? inArray(claims.id, ids) : undefined));
  return Promise.all(
    rows
      .filter((row) => row.id !== claimId)
      .map(async (row) => ({
        ...row,
        patientName: row.extracted?.patientName.value ?? null,
        pages: await getPages(db, row.id),
      })),
  );
}

export type ClaimDetailData = Omit<ClaimDetail, "coreBusy" | "coreError">;

export async function getClaimDetail(db: Db, claimId: string): Promise<ClaimDetailData | null> {
  if (!isUuid(claimId)) return null;
  const [row] = await db
    .select({
      ...summaryColumns,
      officerReason: claims.officerReason,
      updatedAt: claims.updatedAt,
      readyAt: claims.readyAt,
      policy: claims.policy,
      extracted: claims.extracted,
      adjudication: claims.adjudication,
      citations: claims.citations,
    })
    .from(claims)
    .where(eq(claims.id, claimId));
  if (!row) return null;
  const { policy, extracted, adjudication, citations, officerReason, updatedAt, readyAt, ...summary } = row;
  const plan: Plan | null = policy?.plan ?? null;
  const references = adjudication?.fraudSignals.flatMap((s) => (s.relatedClaimId ? [s.relatedClaimId] : [])) ?? [];

  const [files, pages, audit, submissions, related] = await Promise.all([
    db
      .select({ id: claimFiles.id, fileName: claimFiles.fileName })
      .from(claimFiles)
      .where(eq(claimFiles.claimId, claimId))
      .orderBy(asc(claimFiles.position)),
    getPages(db, claimId),
    db.select().from(auditEvents).where(eq(auditEvents.claimId, claimId)).orderBy(asc(auditEvents.id)),
    db.select().from(soapSubmissions).where(eq(soapSubmissions.claimId, claimId)).orderBy(desc(soapSubmissions.createdAt)),
    getRelated(db, claimId, references),
  ]);

  return {
    claim: {
      ...toSummary(summary as SummaryRow),
      officerReason,
      updatedAt: updatedAt.toISOString(),
      readyAt: readyAt?.toISOString() ?? null,
    },
    files,
    pages,
    policy,
    plan,
    clauses: plan ? { ...policyClauses[plan] } : {},
    extracted,
    adjudication,
    citations: citations ?? [],
    audit: audit.map(({ claimId: _, createdAt, ...event }) => ({ ...event, createdAt: createdAt.toISOString() })),
    submissions: submissions.map(({ claimId: _, requestId: __, createdAt, updatedAt: updated, ...s }) => ({
      ...s,
      createdAt: createdAt.toISOString(),
      updatedAt: updated.toISOString(),
    })),
    related,
  };
}
