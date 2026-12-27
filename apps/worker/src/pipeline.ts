import { createHash } from "node:crypto";
import { adjudicationSchema, extractedClaimSchema, type Adjudication, type ExtractedClaim } from "@starr/contracts";
import { auditEvents, claimFiles, claims, type Db } from "@starr/db";
import { downloadFile, redactUrl, type Download, type Storage } from "@starr/storage";
import { asc, eq } from "drizzle-orm";

export interface PipelineContext {
  db: Db;
  storage: Storage;
  /** Defaults to the SSRF-safe downloader. */
  download?: (url: string) => Promise<Download>;
}

export type ClaimRow = typeof claims.$inferSelect;
export type ClaimFileRow = typeof claimFiles.$inferSelect;
type ClaimUpdate = Partial<typeof claims.$inferInsert>;

/**
 * Downloads the files, then adjudicates. Safe to re-run. If the claim is
 * resubmitted meanwhile, this run's writes are dropped.
 */
export async function processClaim(ctx: PipelineContext, claimId: string): Promise<void> {
  const { db } = ctx;
  const startedAt = Date.now();
  const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
  if (!claim || claim.status === "ready") return;
  const files = await loadFiles(db, claimId);
  const generation = files[0]?.id;
  if (!generation) throw new Error("Claim has no files");

  if (!(await updateIfCurrent(db, claimId, generation, { status: "processing", progressStep: "downloading", progressPercent: 10, error: null }))) return;
  await downloadFiles(ctx, claim, files);
  if (!(await updateIfCurrent(db, claimId, generation, { progressStep: "adjudicating", progressPercent: 70 }))) return;

  // ===== STUB START: replace with extraction and adjudication =====
  const { extracted, adjudication } = placeholderResult(claim);
  // ===== STUB END =====

  await updateIfCurrent(
    db, claimId, generation,
    { status: "ready", progressStep: "ready", progressPercent: 100, extracted, adjudication, readyAt: new Date() },
    { action: "claim.ready", detail: { decision: adjudication.decision, stub: true }, durationMs: Date.now() - startedAt },
  );
}

export async function loadFiles(db: Pick<Db, "select">, claimId: string): Promise<ClaimFileRow[]> {
  return db.select().from(claimFiles).where(eq(claimFiles.claimId, claimId)).orderBy(asc(claimFiles.position));
}

/**
 * Writes only if the claim still has the file set identified by `generation`
 * (resubmission replaces file ids). The row lock excludes a concurrent resubmit.
 */
export async function updateIfCurrent(
  db: Db,
  claimId: string,
  generation: string,
  values: ClaimUpdate,
  audit?: { action: string; detail?: Record<string, unknown>; durationMs?: number },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [claim] = await tx.select({ id: claims.id }).from(claims).where(eq(claims.id, claimId)).for("update");
    if (!claim || (await loadFiles(tx, claimId))[0]?.id !== generation) return false;
    await tx.update(claims).set({ ...values, updatedAt: new Date() }).where(eq(claims.id, claimId));
    if (audit) await tx.insert(auditEvents).values({ claimId, actor: "system", ...audit });
    return true;
  });
}

async function downloadFiles(ctx: PipelineContext, claim: ClaimRow, files: ClaimFileRow[]): Promise<void> {
  const download = ctx.download ?? downloadFile;
  // Sequential, to bound memory at one file (up to 25 MB) per job.
  for (const file of files) {
    if (file.storageKey) continue;
    if (!file.sourceUrl) throw new Error(`File ${file.fileName} has neither stored content nor a source URL`);
    let result: Download;
    try {
      result = await download(file.sourceUrl);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Download failed for ${redactUrl(file.sourceUrl)}: ${reason}`, { cause: error });
    }
    const storageKey = `claims/${claim.id}/${file.id}`;
    await ctx.storage.put(storageKey, result.data);
    await ctx.db
      .update(claimFiles)
      .set({
        storageKey,
        mimeType: sniffMimeType(result.data) ?? result.contentType,
        sha256: createHash("sha256").update(result.data).digest("hex"),
      })
      .where(eq(claimFiles.id, file.id));
  }
}

function sniffMimeType(data: Buffer): string | null {
  const magic = data.subarray(0, 12).toString("latin1");
  if (magic.startsWith("%PDF-")) return "application/pdf";
  if (magic.startsWith("\x89PNG")) return "image/png";
  if (magic.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (magic.startsWith("RIFF") && magic.slice(8) === "WEBP") return "image/webp";
  return null;
}

/** STUB output: schema-valid, clearly marked, and never an approval. */
function placeholderResult(claim: ClaimRow): { extracted: ExtractedClaim; adjudication: Adjudication } {
  const empty = { value: null, confidence: 0, source: null };
  return {
    extracted: extractedClaimSchema.parse({
      patientName: empty, patientAge: empty, policyNumber: empty, hospitalName: empty, billNumber: empty,
      admissionDate: empty, dischargeDate: empty, diagnosis: empty, procedureName: empty,
      dayCareMentioned: empty, statedTotal: empty, lineItems: [], identities: [],
    }),
    adjudication: adjudicationSchema.parse({
      ruleVersion: "v1_pre_2027", claimType: "inpatient", network: claim.network, decision: "query",
      totalBilled: 0, payableAmount: 0, copayPercent: 0, effectiveDischargeDate: null,
      lines: [], waterfall: [], clauses: [], reasons: ["STUB: adjudication is not implemented yet"], fraudSignals: [],
    }),
  };
}
