import { randomUUID } from "node:crypto";
import { claims, createDb } from "@starr/db";

/** Migrated scratch database; database tests are skipped without it. */
export const databaseUrl = process.env.TEST_DATABASE_URL;

export async function testDb() {
  const { db, pool } = createDb(databaseUrl);
  async function newClaim(externalId = `TEST-${Date.now()}-${randomUUID().slice(0, 8)}`) {
    const [row] = await db.insert(claims).values({ externalId, policyNumber: "STH2400074", source: "upload" }).returning();
    return { claimId: row!.id, externalClaimId: externalId };
  }
  const submissions = async (claimId: string) =>
    (await pool.query("select * from soap_submissions where claim_id = $1 order by created_at", [claimId])).rows;
  return { db, pool, newClaim, submissions };
}
