import { fileURLToPath } from "node:url";
import { auditEvents, claimFiles, claims, createDb } from "@starr/db";
import { PROCESS_CLAIM_QUEUE } from "@starr/contracts";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { startQueue } from "../src/queue.ts";

// Needs a disposable database, e.g. postgres://localhost:5432/starr_api_dev
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("eval hook", () => {
  const { db, pool } = createDb(url ?? "postgres://unused");
  let queue: Awaited<ReturnType<typeof startQueue>>;
  let app: ReturnType<typeof createApp>;
  const run = Date.now().toString(36);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
    queue = await startQueue(url!);
    app = createApp({ db, enqueue: queue.enqueue, enableEvalHook: true });
  });
  afterAll(async () => {
    await queue.boss.stop();
    await pool.end();
  });

  const body = (id: string, over: object = {}) => ({ claim_id: id, policy_number: "P1", files: ["https://example.com/a.pdf"], network: true, ...over });
  const post = (payload: unknown) =>
    app.request("/api/eval/claims", { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } });
  const row = async (id: string) => (await db.select().from(claims).where(eq(claims.externalId, id)))[0]!;
  const jobs = async (claimId: string) =>
    Number((await db.execute(sql`select count(*) as n from pgboss.job where name = ${PROCESS_CLAIM_QUEUE} and data->>'claimId' = ${claimId}`)).rows[0]!.n);

  it("creates one row and one job for 10 simultaneous identical posts", async () => {
    const id = `C ${run}/a?#%`;
    const responses = await Promise.all(Array.from({ length: 10 }, () => post(body(id))));
    expect(responses.map((r) => r.status)).toEqual(Array(10).fill(200));
    const urls = new Set(await Promise.all(responses.map(async (r) => ((await r.json()) as { status_url: string }).status_url)));
    expect([...urls]).toEqual([`/api/eval/claims/${encodeURIComponent(id)}/status`]);
    const rows = await db.select().from(claims).where(eq(claims.externalId, id));
    expect(rows).toHaveLength(1);
    expect(await jobs(rows[0]!.id)).toBe(1);
    expect(await (await app.request([...urls][0]!)).json()).toEqual({ status: "queued" });
    const events = await db.select().from(auditEvents).where(eq(auditEvents.claimId, rows[0]!.id));
    expect(events.filter((e) => e.action === "claim.queued")).toHaveLength(1);
  });

  it("reprocesses changed or failed claims and never shows a stale result", async () => {
    const id = `R-${run}`;
    await post(body(id));
    const first = await row(id);
    const field = { value: null, confidence: 0, source: null };
    await db.update(claims).set({
      status: "ready",
      extracted: {
        patientName: { value: "A", confidence: 1, source: null }, patientAge: field, policyNumber: field, hospitalName: field,
        billNumber: field, admissionDate: field, dischargeDate: field, diagnosis: field, procedureName: field,
        dayCareMentioned: field, statedTotal: field, lineItems: [], identities: [],
      },
      adjudication: {
        ruleVersion: "v1_pre_2027", claimType: "daycare", network: true, decision: "approve", totalBilled: 10, payableAmount: 10,
        copayPercent: 0, effectiveDischargeDate: null, lines: [], waterfall: [], clauses: [], reasons: [], fraudSignals: [],
      },
    }).where(eq(claims.id, first.id));
    const status = async () => (await app.request(`/api/eval/claims/${id}/status`)).json();
    expect(await status()).toMatchObject({ status: "ready", result: { payable_amount: 10, claim_type: "daycare", fields: { patient_name: "A" } } });

    await post(body(id));
    expect(await jobs(first.id)).toBe(1);
    await post(body(id, { files: ["https://example.com/b.pdf", "https://example.com/c.pdf"] }));
    expect(await status()).toEqual({ status: "queued" });
    expect(await jobs(first.id)).toBe(2);
    expect(await db.select().from(claimFiles).where(eq(claimFiles.claimId, first.id))).toHaveLength(2);

    await db.update(claims).set({ status: "failed" }).where(eq(claims.id, first.id));
    await post(body(id, { files: ["https://example.com/b.pdf", "https://example.com/c.pdf"] }));
    expect((await row(id)).status).toBe("queued");
    expect(await jobs(first.id)).toBe(3);
  });

  it("validates input, 404s unknown claims, and hides the hook when disabled", async () => {
    expect((await post({ claim_id: "x" })).status).toBe(400);
    expect((await post(body("x", { files: ["file:///etc/passwd"] }))).status).toBe(400);
    expect((await post(body(".."))).status).toBe(400);
    expect((await app.request(`/api/eval/claims/nope-${run}/status`)).status).toBe(404);
    const off = createApp({ db, enqueue: queue.enqueue, enableEvalHook: false });
    expect((await off.request("/api/eval/claims", { method: "POST", body: "{}" })).status).toBe(404);
    expect((await off.request("/healthz")).status).toBe(200);
  });
});
