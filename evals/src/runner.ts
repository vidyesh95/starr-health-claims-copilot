import { evalClaimAcceptedSchema, evalStatusSchema, type EvalClaimRequest } from "@starr/contracts";
import type { EvalItem } from "./cases.ts";
import type { ClaimOutcome } from "./metrics.ts";

export interface RunOptions {
  baseUrl: string;
  filesBaseUrl: string;
  runId: string;
  concurrency: number;
  timeoutMs: number;
  pollMs: number;
  onDone?: (outcome: ClaimOutcome) => void;
}

const message = (error: unknown) =>
  error instanceof Error ? `${error.message}${error.cause instanceof Error ? `: ${error.cause.message}` : ""}` : String(error);

async function json(url: string | URL, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

async function submit(item: EvalItem, claimId: string, options: RunOptions): Promise<URL> {
  const base = options.baseUrl.replace(/\/+$/, "");
  const files = options.filesBaseUrl.replace(/\/+$/, "");
  const body: EvalClaimRequest = {
    claim_id: claimId,
    policy_number: item.policyNumber,
    files: item.files.map((f) => `${files}/${f.split("/").map(encodeURIComponent).join("/")}`),
    ...(item.network !== undefined && { network: item.network }),
  };
  const accepted = evalClaimAcceptedSchema.parse(
    await json(`${base}/api/eval/claims`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return new URL(accepted.status_url, `${base}/`);
}

async function poll(statusUrl: URL, deadline: number, pollMs: number) {
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const status = evalStatusSchema.parse(await json(statusUrl));
      if (status.status === "failed") return { error: "claim failed" };
      if (status.status === "ready") {
        return status.result ? { result: status.result } : { error: "ready without a result" };
      }
    } catch (error) {
      // A restart or a blip must not lose the claim; keep polling until the deadline.
      lastError = message(error);
    }
    await new Promise((done) => setTimeout(done, pollMs));
  }
  return { error: `timed out${lastError ? ` (${lastError})` : ""}` };
}

/**
 * Submits strictly in the given order (duplicate detection flags the later claim)
 * with at most `concurrency` claims in flight. Outcomes keep the input order.
 */
export async function runClaims(items: EvalItem[], options: RunOptions): Promise<ClaimOutcome[]> {
  const outcomes: Promise<ClaimOutcome>[] = [];
  const inFlight = new Set<Promise<unknown>>();
  let accepted = 0;
  for (const item of items) {
    while (inFlight.size >= Math.max(1, options.concurrency)) await Promise.race(inFlight);
    const claimId = `${options.runId}-${item.id}`;
    const started = Date.now();
    const finish = (rest: Partial<ClaimOutcome>): ClaimOutcome => {
      const outcome = { item, claimId, latencyMs: Date.now() - started, ...rest };
      options.onDone?.(outcome);
      return outcome;
    };
    let statusUrl: URL;
    try {
      statusUrl = await submit(item, claimId, options);
      accepted++;
    } catch (error) {
      // Nothing accepted yet means the target is wrong or down: say so instead of failing 60 times.
      if (!accepted) throw new Error(`Cannot submit to ${options.baseUrl}: ${message(error)}`, { cause: error });
      outcomes.push(Promise.resolve(finish({ error: message(error) })));
      continue;
    }
    const task = poll(statusUrl, started + options.timeoutMs, options.pollMs).then(finish);
    const slot: Promise<unknown> = task.finally(() => inFlight.delete(slot));
    inFlight.add(slot);
    outcomes.push(task);
  }
  return Promise.all(outcomes);
}
