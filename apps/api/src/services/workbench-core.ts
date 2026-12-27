import { auditEvents, claims, type Db, soapSubmissions } from "@starr/db";
import { pushDecision, reconcile, SoapCoreClient } from "@starr/soap-core";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { WorkbenchError } from "./workbench-actions.ts";

/** Each running call holds a pool connection, so only a few may run at once. */
const MAX_RUNNING = 4;

type Kind = "push" | "reconcile";

/**
 * Core calls take seconds, sometimes much longer, so they run after the request returns
 * and the browser polls. The state is per process; the submission row is the durable record.
 */
export function coreService(db: Db, createClient: () => SoapCoreClient = () => new SoapCoreClient()) {
  let client: SoapCoreClient | undefined;
  const running = new Map<string, Kind>();
  const errors = new Map<string, string>();

  const connect = () => {
    try {
      return (client ??= createClient());
    } catch {
      throw new WorkbenchError(503, "the core system connection is not configured");
    }
  };

  async function start(claimId: string, kind: Kind, prepare: () => Promise<(client: SoapCoreClient) => Promise<unknown>>) {
    if (!z.uuid().safeParse(claimId).success) throw new WorkbenchError(404, "claim not found");
    if (running.has(claimId)) throw new WorkbenchError(409, "a core system call is already running for this claim");
    if (running.size >= MAX_RUNNING) throw new WorkbenchError(429, "several core calls are running, try again shortly");
    // Reserved before any await, so a double click cannot start two.
    running.set(claimId, kind);
    errors.delete(claimId);
    let work: (client: SoapCoreClient) => Promise<unknown>;
    let core: SoapCoreClient;
    try {
      core = connect();
      work = await prepare();
    } catch (error) {
      running.delete(claimId);
      throw error;
    }
    void work(core)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        errors.set(claimId, message);
        console.error(`core ${kind} for claim ${claimId} failed: ${message}`);
      })
      .finally(() => running.delete(claimId));
  }

  return {
    state: (claimId: string) => ({ coreBusy: running.get(claimId) ?? null, coreError: errors.get(claimId) ?? null }),

    push: (claimId: string, officer: string) =>
      start(claimId, "push", async () => {
        const [claim] = await db.select().from(claims).where(eq(claims.id, claimId));
        if (!claim) throw new WorkbenchError(404, "claim not found");
        const { officerDecision: decision, officerPayable: payableAmount } = claim;
        if (claim.status !== "ready" || !decision || payableAmount === null) {
          throw new WorkbenchError(409, "an officer must decide this claim before it is pushed");
        }
        await db.insert(auditEvents).values({
          claimId,
          actor: "officer",
          actorName: officer,
          action: "claim.push_requested",
          detail: { decision, payableAmount },
        });
        return (core) =>
          pushDecision(db, core, {
            claimId,
            externalClaimId: claim.externalId,
            decision,
            payableAmount,
            remarks: claim.officerReason ?? `Approved by ${officer}`,
          });
      }),

    reconcile: (claimId: string, officer: string) =>
      start(claimId, "reconcile", async () => {
        const [latest] = await db
          .select({ id: soapSubmissions.id })
          .from(soapSubmissions)
          .where(eq(soapSubmissions.claimId, claimId))
          .orderBy(desc(soapSubmissions.createdAt))
          .limit(1);
        if (!latest) throw new WorkbenchError(409, "nothing has been pushed for this claim");
        await db.insert(auditEvents).values({ claimId, actor: "officer", actorName: officer, action: "claim.reconcile_requested" });
        return (core) => reconcile(db, core, latest.id);
      }),
  };
}
export type CoreService = ReturnType<typeof coreService>;
