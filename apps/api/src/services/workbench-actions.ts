import { type Decision, decisionSchema } from "@starr/contracts";
import { auditEvents, claims, type Db } from "@starr/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { readjudicate } from "./workbench-rules.ts";

export class WorkbenchError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 422 | 429 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}

type ClaimRow = typeof claims.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Locks the claim so two officers, or an officer and the worker, cannot interleave. */
async function withReadyClaim<T>(db: Db, claimId: string, work: (tx: Tx, claim: ClaimRow) => Promise<T>): Promise<T> {
  if (!z.uuid().safeParse(claimId).success) throw new WorkbenchError(404, "claim not found");
  return db.transaction(async (tx) => {
    const [claim] = await tx.select().from(claims).where(eq(claims.id, claimId)).for("update");
    if (!claim) throw new WorkbenchError(404, "claim not found");
    if (claim.status !== "ready") throw new WorkbenchError(409, `claim is ${claim.status}, not ready`);
    return work(tx, claim);
  });
}

export const networkSchema = z.object({ network: z.enum(["yes", "no", "unknown"]) });

export async function setNetwork(db: Db, claimId: string, value: "yes" | "no" | "unknown", officer: string) {
  const network = value === "unknown" ? null : value === "yes";
  await withReadyClaim(db, claimId, async (tx, claim) => {
    const { extracted, policy, adjudication: before } = claim;
    if (!extracted || !policy || !before) {
      throw new WorkbenchError(409, "claim has no stored extraction and policy to re-run");
    }
    if (claim.network === network) return;
    const after = readjudicate({
      claim: extracted,
      policy,
      network,
      ruleVersion: claim.ruleVersion ?? before.ruleVersion,
      previous: before,
    });
    const summary = (a: typeof after, n: boolean | null) => ({
      network: n,
      decision: a.decision,
      payableAmount: a.payableAmount,
      copayPercent: a.copayPercent,
    });
    await tx
      .update(claims)
      .set({
        network,
        ruleVersion: after.ruleVersion,
        adjudication: after,
        // Model wording written for the old numbers; the policy text itself is still shown.
        citations: null,
        // A decision taken on other numbers no longer stands.
        officerDecision: null,
        officerPayable: null,
        officerReason: null,
        decidedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(claims.id, claimId));
    await tx.insert(auditEvents).values({
      claimId,
      actor: "officer",
      actorName: officer,
      action: "claim.network_changed",
      detail: {
        before: summary(before, claim.network),
        after: summary(after, network),
        clearedDecision: claim.officerDecision,
      },
    });
  });
}

const reason = z.string().trim().min(5, "a reason of at least 5 characters is required").max(2000);

export const decisionRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), expectedPayable: z.number().int().nonnegative() }),
  z.object({
    action: z.literal("override"),
    decision: decisionSchema,
    payableAmount: z.number().int().nonnegative(),
    reason,
  }),
  z.object({ action: z.literal("query"), reason }),
]);
export type DecisionRequest = z.infer<typeof decisionRequestSchema>;

export async function decide(db: Db, claimId: string, request: DecisionRequest, officer: string) {
  await withReadyClaim(db, claimId, async (tx, claim) => {
    const system = claim.adjudication;
    if (!system) throw new WorkbenchError(409, "claim has no adjudication");
    let decision: Decision;
    let payable: number;
    let note: string | null = null;

    if (request.action === "approve") {
      if (system.decision === "query") {
        throw new WorkbenchError(409, "the system recommends a query: send the query, or override with a reason");
      }
      if (request.expectedPayable !== system.payableAmount) {
        throw new WorkbenchError(409, "the amount changed since this page was loaded: review it again");
      }
      decision = system.decision;
      payable = system.payableAmount;
    } else if (request.action === "query") {
      decision = "query";
      payable = 0;
      note = request.reason;
    } else {
      ({ decision, payableAmount: payable, reason: note } = request);
      const pays = decision === "approve" || decision === "partial";
      if (pays && payable <= 0) throw new WorkbenchError(422, `${decision} needs a payable amount above zero`);
      if (!pays && payable !== 0) throw new WorkbenchError(422, `${decision} must have a payable amount of zero`);
      const ceiling = Math.min(system.totalBilled, claim.policy?.sumInsured ?? Infinity);
      if (payable > ceiling) throw new WorkbenchError(422, `payable amount cannot exceed INR ${ceiling}`);
    }

    await tx
      .update(claims)
      .set({ officerDecision: decision, officerPayable: payable, officerReason: note, decidedAt: new Date(), updatedAt: new Date() })
      .where(eq(claims.id, claimId));
    await tx.insert(auditEvents).values({
      claimId,
      actor: "officer",
      actorName: officer,
      action: { approve: "claim.approved", override: "claim.overridden", query: "claim.queried" }[request.action],
      detail: {
        before: {
          decision: claim.officerDecision ?? system.decision,
          payableAmount: claim.officerPayable ?? system.payableAmount,
        },
        after: { decision, payableAmount: payable },
        reason: note,
      },
    });
  });
}
