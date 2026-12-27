import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adjudicate } from "@starr/rules-engine";
import { afterEach, expect, it, vi } from "vitest";
import { m7Cases, policyFor, toExtractedClaim } from "../src/cases.ts";
import { serveFiles } from "../src/files.ts";
import { main } from "../src/index.ts";

/** A stand-in for the eval hook that downloads the files and runs the real engine. */
async function fakeHook(tamper: { duplicate?: boolean } = {}) {
  const submitted: string[] = [];
  const results = new Map<string, unknown>();
  const polled = new Set<string>();
  const server: Server = createServer(async (request, response) => {
    const send = (body: unknown, status = 200) => response.writeHead(status).end(JSON.stringify(body));
    if (request.method === "POST") {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw) as { claim_id: string; policy_number: string; files: string[] };
      submitted.push(body.claim_id);
      for (const url of body.files) expect((await fetch(url)).headers.get("content-type")).toBe("image/jpeg");
      const c = m7Cases().find((x) => body.claim_id.endsWith(x.id))!;
      const a = adjudicate({ claim: toExtractedClaim(c), policy: policyFor(c.policyNumber), network: c.network });
      results.set(body.claim_id, {
        decision: a.decision, payable_amount: a.payableAmount, claim_type: a.claimType,
        fields: {
          patient_name: c.member.name, admission_date: c.admissionDate, discharge_date: c.dischargeDate,
          diagnosis: c.diagnosis, total_billed: a.totalBilled,
        },
        fraud_flags: tamper.duplicate ? ["duplicate_bill"] : [],
      });
      return send({ status_url: `/status/${body.claim_id}` });
    }
    const id = request.url!.split("/").pop()!;
    if (!polled.has(id)) {
      polled.add(id);
      return send({ status: "processing" });
    }
    send({ status: "ready", result: results.get(id) });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, submitted, close: () => new Promise((done) => (server.close(done), server.closeAllConnections())) };
}

const out = mkdtempSync(join(tmpdir(), "starr-eval-"));
let hook: Awaited<ReturnType<typeof fakeHook>> | undefined;
afterEach(async () => {
  await hook?.close();
  vi.restoreAllMocks();
});
const args = (url: string) => ["--", "--set", "m7", "--base-url", url, "--run-id", "t1", "--poll-ms", "5", "--out", out];

it("runs the m7 set over HTTP, in order, and passes the gate", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  hook = await fakeHook();
  expect(await main(args(hook.url), {})).toBe(0);
  expect(hook.submitted).toEqual(m7Cases().map((c) => `t1-${c.id}`));
  const report = JSON.parse(readFileSync(join(out, "m7.json"), "utf8"));
  expect(report.gates).toEqual([expect.objectContaining({ passed: true, detail: "8/8 (need all)" })]);
  expect(report.misses).toEqual([]);
  expect(report.beforeAfter.map((b: { before: { payable_amount: number } }) => b.before.payable_amount)).toEqual(
    m7Cases().map((c) => c.before.payable_amount),
  );
  expect(readFileSync(join(out, "m7.md"), "utf8")).toContain("typed case data");
});

it("exits 2 and says why when the database already held these bills", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  hook = await fakeHook({ duplicate: true });
  expect(await main(args(hook.url), {})).toBe(2);
  expect(error).toHaveBeenCalledWith(expect.stringContaining("not fresh"));
});

it("fails fast when the target is down", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  await expect(main(args("http://127.0.0.1:1"), {})).rejects.toThrow("Cannot submit");
});

it("serves only the listed files", async () => {
  const server = await serveFiles(["cases/files/M7-A/bill.jpg"]);
  try {
    expect((await fetch(`${server.url}/cases/files/M7-A/bill.jpg`)).status).toBe(200);
    for (const path of ["cases/m7.json", "cases/files/M7-A/..%2f..%2f..%2fpackage.json", "%E0"]) {
      expect((await fetch(`${server.url}/${path}`)).status).toBe(404);
    }
  } finally {
    await server.close();
    rmSync(out, { recursive: true, force: true });
  }
});
