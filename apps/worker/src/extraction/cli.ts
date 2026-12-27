/**
 * Scores extraction on dataset claims.
 *   pnpm exec tsx apps/worker/src/extraction/cli.ts [CLM001 ...] [--jobs=4]
 * Raw model responses are cached in EXTRACT_CACHE_DIR (default .local-state/extract-cache),
 * so re-runs cost nothing. The responses contain document text: keep the folder out of git.
 */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { costInr, GeminiAdapter, type LlmCall } from "@starr/llm";
import { adjudicate } from "@starr/rules-engine";
import type { Policy } from "@starr/contracts";
import { extractClaim } from "./index.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const dataset = join(root, "assets/dataset/1797832538736-starr_claims_v1");

try {
  process.loadEnvFile(join(root, ".env"));
} catch {
  // The environment may already hold the key.
}

// After .env, so it can set the folder. Relative paths start at the repo root.
const cache = resolve(root, process.env.EXTRACT_CACHE_DIR || ".local-state/extract-cache");
const spendLog = join(cache, "spend.jsonl");
/** Optional pacing of uncached calls per model, for rate-limited keys. */
const rpm = Number(process.env.GEMINI_RPM) || 0;
const nextStart = new Map<string, number>();

let spentNow = 0;

/** Replays recorded responses. The key covers URL and body only, never headers. */
const cachingFetch: typeof fetch = async (input, init) => {
  const url = String(input);
  const key = createHash("sha256").update(url).update(String(init?.body)).digest("hex");
  const file = join(cache, `${key}.json`);
  const replay = (body: string, latencyMs: number) =>
    new Response(body, { headers: { "x-recorded-latency-ms": String(latencyMs) } });
  try {
    const hit = JSON.parse(await readFile(file, "utf8")) as { body: string; latencyMs: number };
    return replay(hit.body, hit.latencyMs);
  } catch {
    // Not cached yet.
  }
  const model = url.split("/models/")[1]?.split(":")[0] ?? "";
  if (rpm) {
    const at = Math.max(Date.now(), nextStart.get(model) ?? 0);
    nextStart.set(model, at + 60_000 / rpm);
    await new Promise((done) => setTimeout(done, at - Date.now()));
    // The caller's timer ran while this request was held back, so restart it.
    init = { ...init, signal: AbortSignal.timeout(model.endsWith("lite") ? 40_000 : 20_000) };
  }
  const started = Date.now();
  const response = await fetch(input, init);
  if (!response.ok) return response;
  const body = await response.text();
  const latencyMs = Date.now() - started;
  const payload = JSON.parse(body) as {
    candidates?: { finishReason?: string; content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  const usage = payload.usageMetadata;
  const cost = costInr(
    model,
    usage?.promptTokenCount ?? 0,
    (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
    Number(process.env.USD_INR || 90),
  );
  spentNow += cost;
  await appendFile(spendLog, `${JSON.stringify({ model, costInr: cost, latencyMs })}\n`);
  // Only complete JSON answers are kept, so a retry of a bad one reaches the model.
  try {
    JSON.parse(payload.candidates![0]!.content!.parts!.map((p) => p.text ?? "").join(""));
    if (payload.candidates![0]!.finishReason === "STOP") await writeFile(file, JSON.stringify({ body, latencyMs }));
  } catch {
    // Incomplete answer.
  }
  return replay(body, latencyMs);
};

interface Gold {
  claim_id: string;
  decision: string;
  payable_amount: number;
  patient_name: string;
  admission_date: string;
  discharge_date: string;
  diagnosis: string;
  total_billed: number;
}

const FIELDS = ["patient_name", "admission_date", "discharge_date", "diagnosis", "total_billed"] as const;

async function main() {
  await mkdir(cache, { recursive: true });
  const index = JSON.parse(await readFile(join(dataset, "claims_index.json"), "utf8")) as {
    claim_id: string;
    files: string[];
  }[];
  const gold = JSON.parse(await readFile(join(dataset, "gold_set_20.json"), "utf8")) as Gold[];
  const policies = JSON.parse(
    await readFile(join(root, "packages/rules-engine/test/fixtures/policies.json"), "utf8"),
  ) as Record<string, Policy>;
  const args = process.argv.slice(2);
  const named = args.filter((a) => !a.startsWith("--"));
  const ids = named.length ? named : gold.map((g) => g.claim_id);
  const jobs = Number(args.find((a) => a.startsWith("--jobs="))?.slice(7) ?? 4);
  const llm = new GeminiAdapter({ fetch: cachingFetch });

  const run = async (id: string) => {
    const entry = index.find((c) => c.claim_id === id);
    if (!entry) throw new Error(`unknown claim ${id}`);
    const files = await Promise.all(
      entry.files.map(async (fileName) => ({
        fileId: fileName,
        fileName,
        bytes: await readFile(join(dataset, "claims", id, fileName)),
      })),
    );
    const calls: LlmCall[] = [];
    const started = Date.now();
    const result = await extractClaim({ files, llm, onLlmCall: (c) => calls.push(c) });
    const seconds = (Date.now() - started) / 1000;
    await writeFile(
      join(cache, `result-${id}.json`),
      JSON.stringify({ ...result, pages: result.pages.map(({ image: _, ocr: __, ...page }) => page), calls }, null, 1),
    );
    return { id, result, calls, seconds };
  };

  const queue = [...ids];
  const done: Awaited<ReturnType<typeof run>>[] = [];
  const failed: string[] = [];
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          done.push(await run(id));
        } catch (error) {
          failed.push(`${id}: ${error instanceof Error ? error.message : "failed"}`);
        }
      }
    }),
  );
  done.sort((a, b) => a.id.localeCompare(b.id));

  const score = Object.fromEntries(FIELDS.map((f) => [f, { right: 0, of: 0 }]));
  const clean = (v: unknown) => String(v ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  let decisions = 0;
  let payables = 0;
  let adjudicated = 0;
  for (const { id, result, calls, seconds } of done) {
    const { claim, pages } = result;
    const got = {
      patient_name: claim.patientName.value,
      admission_date: claim.admissionDate.value,
      discharge_date: claim.dischargeDate.value,
      diagnosis: claim.diagnosis.value,
      total_billed: claim.statedTotal.value,
    };
    const expected = gold.find((g) => g.claim_id === id);
    const misses: string[] = [];
    const policy = policies[id];
    if (expected && policy) {
      // network is unknown here, as it is for the gold set.
      const outcome = adjudicate({ claim, policy, network: null });
      adjudicated++;
      if (outcome.decision === expected.decision) decisions++;
      else misses.push(`decision got=${outcome.decision} gold=${expected.decision}`);
      if (Math.abs(outcome.payableAmount - expected.payable_amount) <= 1) payables++;
      else misses.push(`payable got=${outcome.payableAmount} gold=${expected.payable_amount}`);
      if (outcome.effectiveDischargeDate !== claim.dischargeDate.value) {
        misses.push(`(effective discharge ${outcome.effectiveDischargeDate})`);
      }
    }
    if (expected) {
      for (const field of FIELDS) {
        score[field]!.of++;
        if (clean(got[field]) === clean(expected[field])) score[field]!.right++;
        else misses.push(`${field} got=${got[field]} gold=${expected[field]}`);
      }
    }
    const lineSum = claim.lineItems.reduce((s, l) => s + l.billedAmount, 0);
    const cost = calls.reduce((s, c) => s + c.costInr, 0);
    const modelSeconds = calls.reduce((s, c) => s + c.latencyMs, 0) / 1000;
    const warned = [...new Set(result.warnings.map((w) => w.code))].join(",");
    console.log(
      `${id} pages=${pages.length} lines=${claim.lineItems.length} sum=${lineSum} stated=${got.total_billed} ` +
        `calls=${calls.length} failed=${calls.filter((c) => !c.ok).length} cost=INR${cost.toFixed(2)} ` +
        `wall=${seconds.toFixed(1)}s model=${modelSeconds.toFixed(1)}s [${warned}]`,
    );
    for (const miss of misses) console.log(`   MISS ${miss}`);
  }
  for (const f of FIELDS) console.log(`${f}: ${score[f]!.right}/${score[f]!.of}`);
  console.log(`decision: ${decisions}/${adjudicated}\npayable (within INR 1): ${payables}/${adjudicated}`);
  for (const f of failed) console.log(`FAILED ${f}`);
  const total = (await readFile(spendLog, "utf8").catch(() => ""))
    .split("\n")
    .filter(Boolean)
    .reduce((s, row) => s + (JSON.parse(row) as { costInr: number }).costInr, 0);
  console.log(`spend this run INR ${spentNow.toFixed(2)}, all runs INR ${total.toFixed(2)}`);
}

await main();
