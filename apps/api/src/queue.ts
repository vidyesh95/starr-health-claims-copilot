import { PROCESS_CLAIM_QUEUE, type ProcessClaimJob } from "@starr/contracts";
import type { Db } from "@starr/db";
import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss, type SendOptions } from "pg-boss";

/** Must match the worker, which consumes both queues. */
export const DEAD_LETTER_QUEUE = `${PROCESS_CLAIM_QUEUE}-dead`;

const JOB_OPTIONS: SendOptions = {
  retryLimit: 3,
  retryDelay: 5,
  retryBackoff: true,
  expireInSeconds: 900,
  deadLetter: DEAD_LETTER_QUEUE,
};

/** `generation` identifies the file set the job was queued for; see the worker. */
export type ClaimJobData = ProcessClaimJob & { generation: string };
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type EnqueueClaim = (tx: Tx, data: ClaimJobData) => Promise<void>;

export async function startQueue(connectionString: string) {
  const boss = new PgBoss({ connectionString, supervise: false, schedule: false });
  boss.on("error", (error) => console.error("pg-boss", error));
  await boss.start();
  await boss.createQueue(DEAD_LETTER_QUEUE);
  await boss.createQueue(PROCESS_CLAIM_QUEUE);
  /** Sends inside the caller's transaction, so the claim and its job commit together. */
  const enqueue: EnqueueClaim = async (tx, data) => {
    const id = await boss.send(PROCESS_CLAIM_QUEUE, data, { ...JOB_OPTIONS, db: fromDrizzle(tx, sql) });
    if (!id) throw new Error(`Could not enqueue claim ${data.claimId}`);
  };
  return { boss, enqueue };
}
