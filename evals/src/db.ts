import type { Adjudication, ExtractedClaim, Policy } from "@starr/contracts";
import { auditEvents, claims, createDb, llmCalls } from "@starr/db";
import { eq, inArray } from "drizzle-orm";
import { percentile } from "./metrics.ts";

export interface StoredClaim {
  extracted: ExtractedClaim | null;
  policy: Policy | null;
  network: boolean | null;
  adjudication: Adjudication | null;
}

export interface Telemetry {
  claims: Map<string, StoredClaim>;
  cost: { claims: number; totalInr: number; meanInr: number; maxInr: number } | null;
  steps: { step: string; count: number; p50Ms: number; p95Ms: number }[];
}

function summarise(samples: [string, number][]): Telemetry["steps"] {
  const groups = new Map<string, number[]>();
  for (const [step, ms] of samples) groups.set(step, [...(groups.get(step) ?? []), ms]);
  return [...groups].map(([step, ms]) => ({ step, count: ms.length, p50Ms: percentile(ms, 50)!, p95Ms: percentile(ms, 95)! }));
}

/** Reads what this run left in the target's database, keyed by the claim ids we sent. */
export async function readTelemetry(connectionString: string, externalIds: string[]): Promise<Telemetry> {
  const { db, pool } = createDb(connectionString);
  try {
    const stored = await db.select().from(claims).where(inArray(claims.externalId, externalIds));
    const ids = stored.map((c) => c.id);
    const calls = await db
      .select({ claim: claims.externalId, purpose: llmCalls.purpose, ms: llmCalls.latencyMs, cost: llmCalls.costInr })
      .from(llmCalls)
      .innerJoin(claims, eq(llmCalls.claimId, claims.id))
      .where(inArray(claims.externalId, externalIds));
    const events = ids.length ? await db.select().from(auditEvents).where(inArray(auditEvents.claimId, ids)) : [];

    const perClaim = new Map<string, number>();
    for (const c of calls) perClaim.set(c.claim, (perClaim.get(c.claim) ?? 0) + Number(c.cost));
    const costs = [...perClaim.values()];
    const total = costs.reduce((a, b) => a + b, 0);
    return {
      claims: new Map(stored.map((c) => [c.externalId, c])),
      cost: costs.length
        ? { claims: costs.length, totalInr: total, meanInr: total / costs.length, maxInr: Math.max(...costs) }
        : null,
      steps: summarise([
        ...calls.map((c): [string, number] => [`llm: ${c.purpose}`, c.ms]),
        ...events.flatMap((e): [string, number][] => (e.durationMs === null ? [] : [[e.action, e.durationMs]])),
      ]),
    };
  } finally {
    await pool.end();
  }
}
