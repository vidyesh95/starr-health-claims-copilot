import { randomUUID } from "node:crypto";
import type { EvalClaimRequest } from "@starr/contracts";
import { auditEvents, claimFiles, claims, type Db } from "@starr/db";
import { asc, eq } from "drizzle-orm";
import type { EnqueueClaim } from "../queue.ts";

export type SubmitOutcome = "created" | "unchanged" | "retried" | "replaced";

function fileNameFromUrl(url: string, position: number): string {
  const last = new URL(url).pathname.split("/").pop() ?? "";
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // Keep the raw segment when it is not valid percent-encoding.
  }
  return name.replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(-200) || `file-${position + 1}`;
}

/**
 * Idempotent on claim_id. The unique index serialises simultaneous inserts and
 * the row lock serialises re-sends, so a claim is one row with one live job.
 */
export async function submitEvalClaim(db: Db, enqueue: EnqueueClaim, input: EvalClaimRequest): Promise<SubmitOutcome> {
  const network = input.network ?? null;
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(claims)
      .values({ externalId: input.claim_id, policyNumber: input.policy_number, network, source: "eval" })
      .onConflictDoNothing({ target: claims.externalId })
      .returning({ id: claims.id });

    let claimId = inserted?.id;
    let outcome: SubmitOutcome = "created";
    if (!claimId) {
      const [existing] = await tx.select().from(claims).where(eq(claims.externalId, input.claim_id)).for("update");
      if (!existing) throw new Error(`Claim ${input.claim_id} disappeared during submit`);
      claimId = existing.id;
      const files = await tx
        .select({ url: claimFiles.sourceUrl })
        .from(claimFiles)
        .where(eq(claimFiles.claimId, claimId))
        .orderBy(asc(claimFiles.position));
      const same =
        existing.policyNumber === input.policy_number &&
        existing.network === network &&
        files.length === input.files.length &&
        files.every((file, i) => file.url === input.files[i]);
      outcome = !same ? "replaced" : existing.status === "failed" ? "retried" : "unchanged";
    }

    await tx.insert(auditEvents).values({
      claimId,
      actor: "system",
      action: "claim.received",
      detail: { externalId: input.claim_id, fileCount: input.files.length, outcome },
    });
    if (outcome === "unchanged") return outcome;

    if (outcome !== "created") {
      // Results are cleared in the same transaction that requeues, so no stale read.
      // A retry keeps its rule version. New documents are a new case, dated by their own admission.
      await tx
        .update(claims)
        .set({
          policyNumber: input.policy_number, network, source: "eval",
          status: "queued", progressStep: "queued", progressPercent: 0, error: null,
          policy: null, extracted: null, adjudication: null, citations: null, billKey: null,
          officerDecision: null, officerPayable: null, officerReason: null, decidedAt: null,
          readyAt: null, updatedAt: new Date(),
          ...(outcome === "replaced" ? { ruleVersion: null } : {}),
        })
        .where(eq(claims.id, claimId));
      await tx.delete(claimFiles).where(eq(claimFiles.claimId, claimId));
    }

    const rows = input.files.map((sourceUrl, position) => ({
      id: randomUUID(), claimId, position, sourceUrl, fileName: fileNameFromUrl(sourceUrl, position),
    }));
    await tx.insert(claimFiles).values(rows);
    await enqueue(tx, { claimId, generation: rows[0]!.id });
    await tx.insert(auditEvents).values({ claimId, actor: "system", action: "claim.queued", detail: { outcome } });
    return outcome;
  });
}
