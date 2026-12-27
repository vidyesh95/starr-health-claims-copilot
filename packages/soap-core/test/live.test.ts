import { describe, expect, it } from "vitest";
import { pushDecision, reconcile, type SoapCall, SoapCoreClient } from "../src/index.ts";
import { databaseUrl, testDb } from "./db.ts";

const config = {
  baseUrl: process.env.SOAP_BASE_URL ?? "https://d1zpa9eaxy19y4.cloudfront.net",
  username: process.env.SOAP_USERNAME ?? "sandbox",
  password: process.env.SOAP_PASSWORD ?? "starr-sandbox",
};

describe.runIf(process.env.SOAP_LIVE === "1")("live sandbox", () => {
  it("fetches a policy and rejects an unknown one", { timeout: 90_000 }, async () => {
    const client = new SoapCoreClient(config);
    expect(await client.getPolicy("STH2400074")).toMatchObject({ plan: "smart", policyNumber: "STH2400074" });
    await expect(client.getPolicy("TEST-NO-SUCH-POLICY")).rejects.toMatchObject({ code: "POLICY_NOT_FOUND" });
  });

  it.skipIf(!databaseUrl)("gate: forced expiry and double push give one reference", { timeout: 110_000 }, async () => {
    const calls: SoapCall[] = [];
    // Client-side renewal is switched off so that the server itself expires the session.
    const client = new SoapCoreClient({ ...config, maxCallsPerSession: 1000, onCall: (c) => void calls.push(c) });
    const store = await testDb();
    try {
      const claim = await store.newClaim();
      await Promise.all(Array.from({ length: 25 }, () => client.getClaimStatus(claim.externalClaimId)));
      const input = { ...claim, decision: "partial" as const, payableAmount: 4321, remarks: "live test <&>" };
      const [a, b] = await Promise.all([
        pushDecision(store.db, client, input),
        pushDecision(store.db, client, input),
      ]);
      const check = await reconcile(store.db, client, a.submissionId);
      const rows = await store.submissions(claim.claimId);

      console.log({
        claim: claim.externalClaimId,
        references: [a.referenceNumber, b.referenceNumber],
        logins: calls.filter((c) => c.operation === "Login").length,
        replayedAfterExpiry: calls.filter((c) => c.sessionRetried).map((c) => c.operation),
        busyRetries: calls.reduce((n, c) => n + c.attempts - 1 - Number(c.sessionRetried), 0),
        reconcile: check,
      });
      expect(calls.some((c) => c.sessionRetried)).toBe(true);
      expect(b.referenceNumber).toBe(a.referenceNumber);
      expect(rows).toHaveLength(1);
      expect(check).toMatchObject({ matched: true, differences: [] });
    } finally {
      await store.pool.end();
    }
  });
});
