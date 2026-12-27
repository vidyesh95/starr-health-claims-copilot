import { PROCESS_CLAIM_QUEUE, processClaimJobSchema } from "@starr/contracts";
import { createDb } from "@starr/db";
import { GeminiAdapter } from "@starr/llm";
import { SoapCoreClient } from "@starr/soap-core";
import { createLocalStorage } from "@starr/storage";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { loadFiles, processClaim, updateIfCurrent, type PipelineContext } from "./pipeline.ts";

/** Must match apps/api/src/queue.ts, which sets retries and dead-lettering per job. */
const DEAD_LETTER_QUEUE = `${PROCESS_CLAIM_QUEUE}-dead`;
const jobSchema = processClaimJobSchema.extend({ generation: z.string().optional() });

const { db, pool } = createDb();
pool.on("error", (error) => console.error("database pool", error));
const ctx: PipelineContext = { db, storage: createLocalStorage(), llm: new GeminiAdapter(), core: new SoapCoreClient() };
const concurrency = Math.max(1, Math.floor(Number(process.env.WORKER_CONCURRENCY)) || 2);

const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, schedule: false });
boss.on("error", (error) => console.error("pg-boss", error));
await boss.start();
await boss.createQueue(DEAD_LETTER_QUEUE);
await boss.createQueue(PROCESS_CLAIM_QUEUE);

/** The job's file set, or null when a resubmission has superseded it. */
async function currentGeneration(claimId: string, queued?: string): Promise<string | null> {
  const current = (await loadFiles(db, claimId))[0]?.id;
  return current && (!queued || queued === current) ? current : null;
}

async function markFailed(claimId: string, generation: string, error: string): Promise<void> {
  await updateIfCurrent(
    db, claimId, generation,
    { status: "failed", progressStep: "failed", error },
    { action: "claim.failed", detail: { error } },
  );
}

await boss.work(
  PROCESS_CLAIM_QUEUE,
  { localConcurrency: concurrency, includeMetadata: true, pollingIntervalSeconds: 1 },
  async ([job]) => {
    if (!job) return;
    const { claimId, generation: queued } = jobSchema.parse(job.data);
    const generation = await currentGeneration(claimId, queued);
    if (!generation) return;
    try {
      await processClaim(ctx, claimId);
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      console.error(`claim ${claimId} attempt ${job.retryCount + 1}/${job.retryLimit + 1} failed: ${message}`);
      if (job.retryCount >= job.retryLimit) await markFailed(claimId, generation, message);
      throw error;
    }
  },
);

// Catches jobs that die without the handler seeing it (crash or expiry on the last attempt).
await boss.work(DEAD_LETTER_QUEUE, async ([job]) => {
  if (!job) return;
  const { claimId, generation: queued } = jobSchema.parse(job.data);
  const generation = await currentGeneration(claimId, queued);
  if (!generation) return;
  const [claim] = (await pool.query("select status from claims where id = $1", [claimId])).rows;
  if (claim?.status === "queued" || claim?.status === "processing") {
    await markFailed(claimId, generation, "Processing did not finish after all retries");
  }
});
console.log(`worker ready, concurrency ${concurrency}`);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("worker stopping");
  // Waits for running jobs; any still running at the timeout go back to retry.
  await boss.stop({ graceful: true, timeout: 45_000 });
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
