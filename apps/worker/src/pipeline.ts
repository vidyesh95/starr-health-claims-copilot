import { createHash, randomUUID } from "node:crypto";
import type { ExtractedClaim, Policy } from "@starr/contracts";
import { auditEvents, claimFiles, claimPages, claims, llmCalls, type Db } from "@starr/db";
import type { LlmAdapter, LlmCall } from "@starr/llm";
import { SoapError, type SoapCoreClient } from "@starr/soap-core";
import { downloadFile, redactUrl, type Download, type Storage } from "@starr/storage";
import { asc, eq, inArray } from "drizzle-orm";
import { adjudicateAndStore } from "./adjudication.ts";
import { explainClauses } from "./citations.ts";
import { extractClaim, type ExtractedPage } from "./extraction/index.ts";

export interface PipelineContext {
  db: Db;
  storage: Storage;
  llm: LlmAdapter;
  core: Pick<SoapCoreClient, "getPolicy">;
  /** Test seam. */
  extract?: typeof extractClaim;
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

  const calls: LlmCall[] = [];
  const onCall = (call: LlmCall) => void calls.push(call);
  try {
    // The core takes 2 to 6 seconds, so look the policy up while the pages are read.
    const [extracted, policy] = await settleBoth(
      claim.extracted ? Promise.resolve(claim.extracted) : extractAndStore(ctx, claim, files, generation, onCall),
      claim.policy ? Promise.resolve(claim.policy) : fetchPolicy(ctx, claim),
    );
    if (!extracted) return;
    const adjudication = await adjudicateAndStore(db, claim, generation, extracted, policy);
    if (!adjudication) return;
    const citations = policy ? await explainClauses(ctx.llm, policy.plan, extracted, adjudication, onCall) : [];
    await updateIfCurrent(
      db, claimId, generation,
      { status: "ready", progressStep: "ready", progressPercent: 100, citations, readyAt: new Date() },
      {
        action: "claim.ready",
        detail: { costInr: calls.reduce((sum, c) => sum + c.costInr, 0), llmCalls: calls.length },
        durationMs: Date.now() - startedAt,
      },
    );
  } finally {
    // Failed attempts cost money too.
    await recordCalls(db, claimId, calls);
  }
}

/** Waits for both before failing, so no work is still running when the job is retried. */
async function settleBoth<A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> {
  const [x, y] = await Promise.allSettled([a, b]);
  if (x.status === "rejected") throw x.reason;
  if (y.status === "rejected") throw y.reason;
  return [x.value, y.value];
}

async function fetchPolicy({ db, core }: PipelineContext, claim: ClaimRow): Promise<Policy | null> {
  const started = Date.now();
  const log = (action: string, detail: Record<string, unknown>) =>
    db.insert(auditEvents).values({ claimId: claim.id, actor: "soap", action, detail, durationMs: Date.now() - started });
  try {
    const policy = await core.getPolicy(claim.policyNumber);
    await log("policy.fetched", { policyNumber: claim.policyNumber, plan: policy.plan });
    return policy;
  } catch (error) {
    const code = error instanceof SoapError ? error.code : "ERROR";
    await log("policy.fetch_failed", { policyNumber: claim.policyNumber, code });
    if (code === "POLICY_NOT_FOUND") return null;
    throw error;
  }
}

/** Null when the claim was resubmitted meanwhile. Stored at once, so a retry does not pay for it again. */
async function extractAndStore(
  ctx: PipelineContext,
  claim: ClaimRow,
  files: ClaimFileRow[],
  generation: string,
  onLlmCall: (call: LlmCall) => void,
): Promise<ExtractedClaim | null> {
  const started = Date.now();
  const keys = await loadFiles(ctx.db, claim.id);
  if (keys[0]?.id !== generation) return null;
  const inputs = await Promise.all(
    keys.map(async (f) => ({ fileId: f.id, fileName: f.fileName, bytes: await ctx.storage.get(f.storageKey!) })),
  );
  const extract = () =>
    (ctx.extract ?? extractClaim)({
      files: inputs,
      llm: ctx.llm,
      onLlmCall,
      onProgress: async ({ step, percent }) => {
        await updateIfCurrent(ctx.db, claim.id, generation, {
          progressStep: step, progressPercent: 10 + Math.round(percent * 0.7),
        });
      },
    });
  let result = await extract();
  // One more try for unread pages; any still unread send the claim to an officer.
  if (result.pages.some((p) => !p.reading)) result = await extract();
  await storePages(ctx, claim.id, files, result.pages);
  const stored = await updateIfCurrent(
    ctx.db, claim.id, generation,
    { extracted: result.claim, progressStep: "adjudicating", progressPercent: 85 },
    {
      action: "claim.extracted",
      detail: { pages: result.pages.length, lineItems: result.claim.lineItems.length, warnings: result.warnings },
      durationMs: Date.now() - started,
    },
  );
  return stored ? result.claim : null;
}

async function storePages(ctx: PipelineContext, claimId: string, files: ClaimFileRow[], pages: ExtractedPage[]): Promise<void> {
  const pageKey = (p: { fileId: string; pageNumber: number }) => `${p.fileId}-${p.pageNumber}`;
  const ids = new Map(pages.map((p) => [pageKey(p), randomUUID()]));
  const rows = await Promise.all(
    pages.map(async (p) => {
      const imageKey = `claims/${claimId}/pages/${pageKey(p)}.jpg`;
      await ctx.storage.put(imageKey, Buffer.from(p.image.jpeg));
      return {
        id: ids.get(pageKey(p))!, fileId: p.fileId, pageNumber: p.pageNumber, imageKey,
        width: p.image.width, height: p.image.height, perceptualHash: p.image.perceptualHash,
        pageType: p.pageType, duplicateOfPageId: p.duplicateOf ? (ids.get(pageKey(p.duplicateOf)) ?? null) : null,
        raw: p.reading, ocr: p.ocr,
      };
    }),
  );
  await ctx.db.transaction(async (tx) => {
    // Lock the files; none left means the claim was resubmitted and these pages are stale.
    const alive = await tx.select({ id: claimFiles.id }).from(claimFiles)
      .where(inArray(claimFiles.id, files.map((f) => f.id))).for("key share");
    if (!alive.length) return;
    await tx.delete(claimPages).where(inArray(claimPages.fileId, files.map((f) => f.id)));
    if (rows.length) await tx.insert(claimPages).values(rows);
  });
}

async function recordCalls(db: Db, claimId: string, calls: LlmCall[]): Promise<void> {
  if (!calls.length) return;
  await db.insert(llmCalls).values(
    calls.map(({ purpose, model, inputTokens, outputTokens, costInr, latencyMs, ok, error }) => ({
      claimId, purpose, model, inputTokens, outputTokens, costInr, latencyMs: Math.round(latencyMs), ok, error,
    })),
  );
  const sum = (pick: (c: LlmCall) => number) => calls.reduce((total, c) => total + pick(c), 0);
  await db.insert(auditEvents).values({
    claimId, actor: "llm", action: "llm.calls",
    detail: {
      calls: calls.length, failed: calls.filter((c) => !c.ok).length, models: [...new Set(calls.map((c) => c.model))],
      costInr: sum((c) => c.costInr), modelTimeMs: Math.round(sum((c) => c.latencyMs)),
    },
  });
}

export async function loadFiles(db: Pick<Db, "select">, claimId: string): Promise<ClaimFileRow[]> {
  return db.select().from(claimFiles).where(eq(claimFiles.claimId, claimId)).orderBy(asc(claimFiles.position));
}

/**
 * Writes only if the claim still has the file set identified by `generation`
 * (resubmission replaces file ids). The row lock excludes a concurrent resubmit.
 */
export async function updateIfCurrent(
  db: Pick<Db, "transaction">,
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
