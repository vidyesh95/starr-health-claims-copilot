import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  InvalidRequestError,
  PolicyNotFoundError,
  redact,
  type SoapCall,
  type SoapClientOptions,
  SoapCoreClient,
  SoapHttpError,
  SoapTimeoutError,
  SystemBusyError,
} from "../src/index.ts";
import { type FakeCore, fakeCore } from "./fake-core.ts";

let core: FakeCore;
let calls: SoapCall[];
const make = (options: SoapClientOptions = {}) =>
  new SoapCoreClient({
    baseUrl: core.url,
    username: "sandbox",
    password: "starr-sandbox",
    backoffBaseMs: 1,
    onCall: (call) => void calls.push(call),
    ...options,
  });
const submission = {
  externalClaimId: "TEST-1",
  decision: "partial" as const,
  payableAmount: 100,
  remarks: "ok",
  requestId: "r1",
};

beforeEach(async () => {
  core = await fakeCore();
  calls = [];
});
afterEach(() => core.close());

describe("SoapCoreClient", () => {
  it("maps a policy to the contract", async () => {
    expect(await make().getPolicy("STH1")).toEqual({
      policyNumber: "STH1",
      plan: "senior",
      memberName: "Test & Member",
      age: 52,
      gender: "F",
      dateOfBirth: "1974-03-09",
      sumInsured: 500000,
      firstPolicyStartDate: "2024-01-20",
    });
  });

  it("logs in once for concurrent calls", async () => {
    const client = make();
    await Promise.all(Array.from({ length: 10 }, (_, i) => client.getPolicy(`P${i}`)));
    expect(core.count("Login")).toBe(1);
  });

  it("renews before the 25-call limit", async () => {
    const client = make();
    await Promise.all(Array.from({ length: 60 }, (_, i) => client.getPolicy(`P${i}`)));
    expect(core.count("Login")).toBe(3);
    expect(calls.some((c) => c.sessionRetried)).toBe(false);
  });

  it("renews by age", async () => {
    const client = make({ sessionTtlMs: 40 });
    await client.getPolicy("A");
    await new Promise((resolve) => setTimeout(resolve, 60));
    await client.getPolicy("B");
    expect(core.count("Login")).toBe(2);
  });

  it("re-logs in once, without a stampede, when the session expires", async () => {
    const client = make();
    await client.getPolicy("A");
    core.expireAll();
    await Promise.all(Array.from({ length: 8 }, (_, i) => client.getPolicy(`P${i}`)));
    expect(core.count("Login")).toBe(2);
    expect(core.count("GetPolicy")).toBe(17);
  });

  it("gives up if the replay is also expired", async () => {
    core.script.push("expired", "expired");
    await expect(make().getPolicy("A")).rejects.toMatchObject({ code: "SESSION_EXPIRED" });
    expect(core.count("GetPolicy")).toBe(2);
  });

  it("retries busy, dropped and 5xx replies", async () => {
    core.script.push("busy", "drop", "http500");
    await make().getPolicy("A");
    expect(calls.at(-1)).toMatchObject({ operation: "GetPolicy", attempts: 4, outcome: "ok" });
  });

  it("stops after maxAttempts", async () => {
    core.script.push("busy", "busy", "busy");
    await expect(make({ maxAttempts: 3 }).getPolicy("A")).rejects.toBeInstanceOf(SystemBusyError);
    expect(core.count("GetPolicy")).toBe(3);
  });

  it("times out and retries", async () => {
    core.script.push("hang");
    await make({ timeoutMs: 100 }).getPolicy("A");
    expect(calls.at(-1)?.attempts).toBe(2);
    core.script.push("hang");
    await expect(make({ timeoutMs: 100, maxAttempts: 1 }).getPolicy("A")).rejects.toBeInstanceOf(SoapTimeoutError);
  });

  it("reports a non-SOAP 5xx as an HTTP error", async () => {
    core.script.push("http500");
    await expect(make({ maxAttempts: 1 }).getPolicy("A")).rejects.toBeInstanceOf(SoapHttpError);
  });

  it("does not retry business faults", async () => {
    await expect(make().getPolicy("NOPE")).rejects.toBeInstanceOf(PolicyNotFoundError);
    core.script.push("invalid");
    await expect(make().getPolicy("A")).rejects.toBeInstanceOf(InvalidRequestError);
    expect(core.count("GetPolicy")).toBe(2);
    await expect(make().submitClaimDecision({ ...submission, payableAmount: 1.5 })).rejects.toBeInstanceOf(
      InvalidRequestError,
    );
    expect(core.count("SubmitClaimDecision")).toBe(0);
  });

  it("ignores a failing audit hook", async () => {
    const onCall = () => {
      throw new Error("audit down");
    };
    await expect(make({ onCall }).getPolicy("A")).resolves.toBeDefined();
  });

  it("escapes input", async () => {
    await make().submitClaimDecision({
      ...submission,
      externalClaimId: "A</core:ClaimId><core:x>",
      remarks: `<b> & "q" '\u0001`,
    });
    const xml = core.log.at(-1)!.xml;
    expect(xml).toContain("<core:ClaimId>A&lt;/core:ClaimId&gt;&lt;core:x&gt;</core:ClaimId>");
    expect(xml).toContain("<core:Remarks>&lt;b&gt; &amp; &quot;q&quot; &apos;</core:Remarks>");
  });

  it("redacts the token and password", async () => {
    const result = await make().submitClaimDecision({ ...submission, remarks: "starr-sandbox" });
    expect(result.requestXml).toContain("<core:SessionToken>[REDACTED]</core:SessionToken>");
    expect(result.requestXml + result.responseXml).not.toMatch(/token-secret|starr-sandbox/);
    expect(redact("<a:Password>p</a:Password><SessionToken>t</SessionToken>")).toBe(
      "<a:Password>[REDACTED]</a:Password><SessionToken>[REDACTED]</SessionToken>",
    );
  });
});
