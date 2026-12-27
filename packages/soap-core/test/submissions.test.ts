import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pushDecision, reconcile, requestIdFor, SoapCoreClient } from "../src/index.ts";
import { databaseUrl, testDb } from "./db.ts";
import { type FakeCore, fakeCore } from "./fake-core.ts";

it("derives a stable request id", () => {
  expect(requestIdFor("A", "approve", 1)).toBe(requestIdFor("a", "approve", 1));
  expect(requestIdFor("a", "approve", 1)).not.toBe(requestIdFor("a", "approve", 2));
  expect(requestIdFor("a", "approve", 1)).not.toBe(requestIdFor("a", "partial", 1));
});

describe.skipIf(!databaseUrl)("submissions", () => {
  let core: FakeCore;
  let store: Awaited<ReturnType<typeof testDb>>;
  const make = (maxAttempts = 3) =>
    new SoapCoreClient({
      baseUrl: core.url,
      username: "sandbox",
      password: "starr-sandbox",
      backoffBaseMs: 1,
      timeoutMs: 200,
      maxAttempts,
    });
  const decision = { decision: "partial" as const, payableAmount: 500, remarks: "r" };

  beforeAll(async () => {
    core = await fakeCore();
    store = await testDb();
  });
  afterAll(async () => {
    await core?.close();
    await store?.pool.end();
  });

  it("turns simultaneous pushes, even from two clients, into one submission", async () => {
    const claim = await store.newClaim();
    const before = core.count("SubmitClaimDecision");
    const one = make();
    const results = await Promise.all(
      [one, one, make(), ...Array.from({ length: 12 }, () => one)].map((client) =>
        pushDecision(store.db, client, { ...claim, ...decision }),
      ),
    );
    expect(new Set(results.map((r) => r.referenceNumber)).size).toBe(1);
    expect(results.filter((r) => !r.reused)).toHaveLength(1);
    expect(core.count("SubmitClaimDecision") - before).toBe(1);
    expect(await store.submissions(claim.claimId)).toHaveLength(1);
  });

  it("sends a new request when the officer returns to an earlier decision", async () => {
    const claim = await store.newClaim();
    const other = { decision: "reject" as const, payableAmount: 0, remarks: "r" };
    const push = (d: typeof decision | typeof other) => pushDecision(store.db, make(), { ...claim, ...d });
    const first = await push(decision);
    await push(other);
    const again = await push(decision);
    expect(again.referenceNumber).not.toBe(first.referenceNumber);
    expect((await push(decision)).referenceNumber).toBe(again.referenceNumber);
    expect(await store.submissions(claim.claimId)).toHaveLength(3);
    expect((await reconcile(store.db, make(), again.submissionId)).matched).toBe(true);
  });

  it("keeps a timed-out push pending and replays the same request id", async () => {
    const claim = await store.newClaim();
    core.script.push("hang");
    await expect(pushDecision(store.db, make(1), { ...claim, ...decision })).rejects.toMatchObject({ code: "TIMEOUT" });
    const [pending] = await store.submissions(claim.claimId);
    expect(pending).toMatchObject({ state: "pending", attempts: 1, reference_number: null });
    expect(pending.request_xml).toContain(pending.request_id);
    const result = await pushDecision(store.db, make(), { ...claim, ...decision });
    expect(result.reused).toBe(false);
    expect(core.references.get(pending.request_id)).toBe(result.referenceNumber);
    const [row] = await store.submissions(claim.claimId);
    expect(row).toMatchObject({ state: "submitted", attempts: 2, error: null });
    expect(row.request_xml + row.response_xml).not.toMatch(/token-secret|starr-sandbox/);
  });

  it("marks a definite rejection as failed", async () => {
    const claim = await store.newClaim();
    core.script.push("invalid");
    await expect(pushDecision(store.db, make(), { ...claim, ...decision })).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
    expect((await store.submissions(claim.claimId))[0]).toMatchObject({ state: "failed" });
  });

  it("reconciles, and records the difference for a superseded decision", async () => {
    const claim = await store.newClaim();
    const client = make();
    const first = await pushDecision(store.db, client, { ...claim, ...decision });
    expect(await reconcile(store.db, client, first.submissionId)).toMatchObject({ matched: true, state: "reconciled" });
    await pushDecision(store.db, client, { ...claim, ...decision, decision: "reject", payableAmount: 0 });
    const stale = await reconcile(store.db, client, first.submissionId);
    expect(stale).toMatchObject({ matched: false, state: "submitted" });
    expect(stale.differences).toHaveLength(2);
    expect((await store.submissions(claim.claimId))[0].error).toContain("reconcile mismatch");
  });
});
