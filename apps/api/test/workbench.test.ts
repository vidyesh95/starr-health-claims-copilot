import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedClaim, Policy, Provenance } from "@starr/contracts";
import { auditEvents, claimFiles, claimPages, claims, createDb, llmCalls } from "@starr/db";
import type { LlmAdapter } from "@starr/llm";
import type { SoapCoreClient } from "@starr/soap-core";
import { adjudicate } from "@starr/rules-engine";
import { createLocalStorage } from "@starr/storage";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { authConfigFromEnv } from "../src/auth.ts";
import { startQueue } from "../src/queue.ts";
import type { ClaimDetail } from "../src/services/workbench-types.ts";

// Needs a disposable database, e.g. postgres://localhost:5432/starr_web_test
const url = process.env.TEST_DATABASE_URL;

it("refuses to start in production without a session secret", () => {
  expect(() => authConfigFromEnv({ NODE_ENV: "production" })).toThrow(/SESSION_SECRET/);
});

describe.skipIf(!url)("workbench API", () => {
  const { db, pool } = createDb(url ?? "postgres://unused");
  let queue: Awaited<ReturnType<typeof startQueue>>;
  let app: ReturnType<typeof createApp>;
  let dir: string;
  let cookie = "";
  const run = Date.now().toString(36);
  const origin = "http://localhost";
  const llm: LlmAdapter = {
    generateJson: (async (request: { onCall?: (c: object) => void }) => {
      request.onCall?.({ model: "test", purpose: "claim_chat", inputTokens: 1, outputTokens: 1, costInr: 0.01, latencyMs: 1, ok: true });
      return { value: { found: true, answer: "Fever [Page 1] and invented [Page 9]." } };
    }) as unknown as LlmAdapter["generateJson"],
    generateText: async () => {
      throw new Error("unused");
    },
  };

  const pushed: { decision: string; payableAmount: number }[] = [];
  const soap = {
    submitClaimDecision: async (input: { decision: string; payableAmount: number }) => {
      pushed.push(input);
      return { referenceNumber: `REF-${run}`, status: "ACCEPTED", requestXml: "<q/>", responseXml: "<r/>" };
    },
    getClaimStatus: async () => ({ status: "DECIDED", referenceNumber: `REF-${run}`, payableAmount: 100 }),
  } as unknown as SoapCoreClient;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
    queue = await startQueue(url!);
    dir = await mkdtemp(join(tmpdir(), "workbench-"));
    app = createApp({
      db,
      enqueue: queue.enqueue,
      enableEvalHook: false,
      workbench: {
        auth: { sessionSecret: "test-secret", username: "officer", password: "pw-123456", demoLogin: false },
        storage: createLocalStorage(dir),
        llm: () => llm,
        soap: () => soap,
      },
    });
    const response = await send("/auth/login", { username: "officer", password: "pw-123456" });
    cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  });
  afterAll(async () => {
    await queue.boss.stop();
    await pool.end();
    await rm(dir, { recursive: true, force: true });
  });

  const get = (path: string, withCookie = true) =>
    app.request(`/api/workbench${path}`, { headers: withCookie ? { cookie } : {} });
  const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/workbench${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", origin, host: "localhost", cookie, ...headers },
    });

  async function seed(status: "ready" | "processing" = "ready") {
    const [{ id } = { id: "" }] = await db
      .insert(claims)
      .values({ externalId: `W-${run}-${Math.random()}`, policyNumber: "P1", source: "eval", status, network: true })
      .returning({ id: claims.id });
    const [{ id: fileId } = { id: "" }] = await db
      .insert(claimFiles)
      .values({ claimId: id, position: 0, fileName: "bill.png" })
      .returning({ id: claimFiles.id });
    const storageKey = `claims/${id}/page-1`;
    await createLocalStorage(dir).put(storageKey, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const [{ id: pageId } = { id: "" }] = await db
      .insert(claimPages)
      .values({ fileId, pageNumber: 1, imageKey: storageKey, width: 10, height: 10 })
      .returning({ id: claimPages.id });

    const source: Provenance = { fileId, pageNumber: 1, verbatimQuote: "q" };
    const field = <T>(value: T | null) => ({ value, confidence: 1, source: value === null ? null : source });
    const extracted: ExtractedClaim = {
      patientName: field("Asha Rao"), patientAge: field(40), policyNumber: field("P1"), hospitalName: field("City"),
      billNumber: field("B1"), admissionDate: field("2027-02-01"), dischargeDate: field("2027-02-03"),
      diagnosis: field("Viral fever"), procedureName: field<string>(null), dayCareMentioned: field<boolean>(null),
      statedTotal: field(10000), identities: [],
      lineItems: [{ id: "l1", description: "Pharmacy", category: "pharmacy", billedAmount: 10000, source }],
    };
    const policy: Policy = {
      policyNumber: "P1", plan: "family", memberName: "Asha Rao", age: 40, gender: "F",
      dateOfBirth: "1987-01-01", sumInsured: 500000, firstPolicyStartDate: "2020-01-01",
    };
    const duplicate = { flag: "duplicate_bill" as const, message: "Same bill as EARLIER-1", evidence: [source], relatedClaimId: "EARLIER-1" };
    const adjudication = adjudicate({ claim: extracted, policy, network: true, duplicateMatches: [{ claimId: "EARLIER-1", evidence: [source] }] });
    adjudication.fraudSignals = [duplicate];
    if (status === "ready") {
      await db.update(claims).set({ extracted, policy, adjudication, ruleVersion: adjudication.ruleVersion, readyAt: new Date() }).where(eq(claims.id, id));
    }
    return { id, pageId };
  }
  const row = async (id: string) => (await db.select().from(claims).where(eq(claims.id, id)))[0]!;
  const events = async (id: string) => db.select().from(auditEvents).where(eq(auditEvents.claimId, id));

  it("requires a session and the right password and origin", async () => {
    const { id, pageId } = await seed();
    for (const path of ["/claims", "/metrics", `/claims/${id}`, `/pages/${pageId}/image`]) {
      expect((await get(path, false)).status).toBe(401);
    }
    expect((await app.request("/api/workbench/claims", { headers: { cookie: "starr_session=forged.sig" } })).status).toBe(401);
    expect((await send("/auth/login", { username: "officer", password: "no" })).status).toBe(401);
    expect((await send("/auth/demo", {})).status).toBe(404);
    expect((await send(`/claims/${id}/decision`, { action: "query", reason: "need bill" }, { origin: "https://evil.example" })).status).toBe(403);
    const image = await get(`/pages/${pageId}/image`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
  });

  it("rejects an override without a reason and records one with it", async () => {
    const { id } = await seed();
    const override = { action: "override", decision: "partial", payableAmount: 100 };
    for (const body of [override, { ...override, reason: "   " }]) {
      expect((await send(`/claims/${id}/decision`, body)).status).toBe(400);
    }
    expect((await row(id)).officerDecision).toBeNull();
    expect((await send(`/claims/${id}/decision`, { ...override, reason: "Agreed package rate" })).status).toBe(200);
    expect((await row(id)).officerPayable).toBe(100);
    const audit = (await events(id)).find((e) => e.action === "claim.overridden");
    expect(audit).toMatchObject({ actor: "officer", actorName: "officer", detail: { reason: "Agreed package rate" } });
  });

  it("guards decisions and pushes", async () => {
    const busy = await seed("processing");
    expect((await send(`/claims/${busy.id}/decision`, { action: "query", reason: "need bill" })).status).toBe(409);
    const { id } = await seed();
    // The stored recommendation has a fraud signal, so it cannot be approved as is.
    const system = (await row(id)).adjudication!;
    expect(system.decision).toBe("query");
    expect((await send(`/claims/${id}/decision`, { action: "approve", expectedPayable: system.payableAmount })).status).toBe(409);
    const over = { action: "override", decision: "approve", payableAmount: 10001, reason: "too much" };
    expect((await send(`/claims/${id}/decision`, over)).status).toBe(422);
    expect((await send(`/claims/${id}/decision`, { ...over, decision: "reject", payableAmount: 5 })).status).toBe(422);
    expect((await send(`/claims/${id}/push`, {})).status).toBe(409);
    expect(pushed).toHaveLength(0);
  });

  it("pushes the officer's decision in the background and reconciles it", async () => {
    const { id } = await seed();
    await send(`/claims/${id}/decision`, { action: "override", decision: "partial", payableAmount: 100, reason: "Package rate" });
    const idle = async () => {
      for (let i = 0; i < 100; i++) {
        const detail = (await (await get(`/claims/${id}`)).json()) as ClaimDetail;
        if (!detail.coreBusy) return detail;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error("core call did not finish");
    };
    expect((await send(`/claims/${id}/push`, {})).status).toBe(202);
    expect((await idle()).submissions).toMatchObject([{ state: "submitted", payableAmount: 100 }]);
    expect(pushed).toMatchObject([{ decision: "partial", payableAmount: 100 }]);
    expect((await send(`/claims/${id}/reconcile`, {})).status).toBe(202);
    expect((await idle()).submissions).toMatchObject([{ state: "reconciled" }]);
  });

  it("re-adjudicates on a network change, keeping the version and duplicate signal", async () => {
    const { id } = await seed();
    const before = (await row(id)).adjudication!;
    await send(`/claims/${id}/decision`, { action: "query", reason: "check hospital" });
    expect((await send(`/claims/${id}/network`, { network: "no" })).status).toBe(200);
    const after = await row(id);
    expect(after.network).toBe(false);
    expect(after.officerDecision).toBeNull();
    expect(after.adjudication).toMatchObject({ ruleVersion: before.ruleVersion, copayPercent: 15, payableAmount: 8500 });
    expect(after.adjudication!.fraudSignals).toEqual(before.fraudSignals);
    const audit = (await events(id)).find((e) => e.action === "claim.network_changed");
    expect(audit?.detail).toMatchObject({ before: { payableAmount: 10000 }, after: { payableAmount: 8500 } });
  });

  it("answers chat with only real citations and logs the call", async () => {
    const { id } = await seed();
    const response = await send(`/claims/${id}/chat`, { question: "What is the diagnosis?" });
    expect(await response.json()).toMatchObject({ found: true, answer: "Fever [Page 1] and invented .", citations: [{ marker: "[Page 1]" }] });
    expect(await db.select().from(llmCalls).where(eq(llmCalls.claimId, id))).toHaveLength(1);
    expect((await row(id)).officerDecision).toBeNull();
  });

  it("accepts only real PDF, JPG and PNG uploads", async () => {
    const upload = (bytes: string, name: string) => {
      const form = new FormData();
      form.set("policyNumber", "P1");
      form.append("files", new Blob([Buffer.from(bytes, "latin1")]), name);
      return app.request("/api/workbench/claims", { method: "POST", body: form, headers: { cookie, origin, host: "localhost" } });
    };
    expect((await upload("MZ-not-a-pdf", "a.pdf")).status).toBe(422);
    const created = await upload("%PDF-1.7\n", "a.pdf");
    expect(created.status).toBe(201);
    const { claimId } = (await created.json()) as { claimId: string };
    expect(await row(claimId)).toMatchObject({ source: "upload", status: "queued" });
  });
});
