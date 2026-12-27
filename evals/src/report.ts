import { adjudicate } from "@starr/rules-engine";
import { policyFor, toExtractedClaim } from "./cases.ts";
import type { StoredClaim, Telemetry } from "./db.ts";
import {
  amountStats, FIELDS, fieldScores, findMisses, fraudFalseAlarms, gates, percentile, type ClaimOutcome,
} from "./metrics.ts";

/**
 * A duplicate flag that cannot come from this run's own claims means the database
 * already held these bills from an earlier run.
 */
export function staleDatabaseEvidence(
  outcomes: ClaimOutcome[],
  runId: string,
  stored: Map<string, StoredClaim> = new Map(),
): string[] {
  return outcomes.flatMap(({ item, claimId, result }) => {
    if (!result?.fraud_flags.includes("duplicate_bill")) return [];
    const related = stored.get(claimId)?.adjudication?.fraudSignals.flatMap((s) => s.relatedClaimId ?? []) ?? [];
    if (related.length) {
      const foreign = related.filter((id) => !id.startsWith(`${runId}-`));
      return foreign.length ? [`${item.id} matches ${foreign.join(", ")} from outside this run`] : [];
    }
    // Without the database: these bills occur once, or gold says there is nothing to query.
    const unexpected = item.group === "m7" || item.group === "hindi" || (item.expected && item.expected.decision !== "query");
    return unexpected ? [`${item.id} is flagged duplicate_bill although its bill should be new`] : [];
  });
}

export function beforeAfter(outcomes: ClaimOutcome[], stored: Map<string, StoredClaim> = new Map()) {
  return outcomes
    .filter((o) => o.item.group === "m7")
    .map(({ item, claimId, result }) => {
      const typed = item.typed!;
      const row = stored.get(claimId);
      const fromDb = !!(row?.extracted && row.policy);
      const before = adjudicate({
        claim: fromDb ? row.extracted! : toExtractedClaim(typed),
        policy: fromDb ? row.policy! : policyFor(typed.policyNumber),
        network: fromDb ? row.network : typed.network,
        ruleVersion: "v1_pre_2027",
      });
      return {
        claim: item.id,
        label: typed.label,
        source: fromDb ? "database extraction" : "typed case data",
        before: { decision: before.decision, payable_amount: before.payableAmount, claim_type: before.claimType },
        expectedBefore: typed.before,
        after: result && { decision: result.decision, payable_amount: result.payable_amount, claim_type: result.claim_type },
        expectedAfter: typed.expected,
      };
    });
}

export interface RunMeta {
  set: string;
  runId: string;
  baseUrl: string;
  startedAt: string;
}

export function buildReport(meta: RunMeta, outcomes: ClaimOutcome[], telemetry: Telemetry | null, notes: string[] = []) {
  const labelled = outcomes.filter((o) => o.item.expected);
  const latencies = outcomes.filter((o) => o.result).map((o) => o.latencyMs);
  return {
    ...meta,
    notes,
    staleDatabase: staleDatabaseEvidence(outcomes, meta.runId, telemetry?.claims),
    gates: gates(outcomes),
    fields: labelled.length ? fieldScores(labelled) : null,
    amounts: labelled.length ? amountStats(labelled) : null,
    fraudFalseAlarms: fraudFalseAlarms(outcomes),
    misses: findMisses(outcomes),
    latencyMs: { claims: latencies.length, p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    cost: telemetry?.cost ?? null,
    steps: telemetry?.steps ?? [],
    beforeAfter: beforeAfter(outcomes, telemetry?.claims),
    claims: outcomes.map(({ item, claimId, result, error, latencyMs }) => ({
      id: item.id, group: item.group, claimId, latencyMs, result: result ?? null, error: error ?? null,
    })),
  };
}
export type Report = ReturnType<typeof buildReport>;

const cell = (v: unknown) => String(v ?? "-").replace(/\|/g, "\\|").replace(/\s+/g, " ");
const table = (head: string[], rows: unknown[][]) =>
  [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");

export function toMarkdown(r: Report): string {
  const out = [`# Eval: ${r.set}`, `Run \`${r.runId}\` against ${r.baseUrl}, ${r.startedAt}.`, ...r.notes];
  if (r.staleDatabase.length) {
    out.push(
      "## INVALID RUN: the database was not fresh",
      "Bills from an earlier run made claims look like duplicates. Reset the database and run again.",
      r.staleDatabase.map((s) => `- ${s}`).join("\n"),
    );
  }
  if (r.gates.length) {
    out.push("## Gates", table(["gate", "result", "score"], r.gates.map((g) => [g.name, g.passed ? "PASS" : "FAIL", g.detail])));
  }
  if (r.fields && r.amounts) {
    const a = r.amounts;
    out.push(
      "## Field accuracy",
      table(
        ["field", "precision", "recall", "F1"],
        FIELDS.map((f) => [f, ...[r.fields![f].precision, r.fields![f].recall, r.fields![f].f1].map((n) => n.toFixed(3))]),
      ),
      "## Decisions and amounts",
      table(["metric", "value"], [
        ["labelled claims (answered)", `${a.total} (${a.answered})`],
        ["decision accuracy", `${(a.decisionAccuracy * 100).toFixed(1)}% (${a.decisionsCorrect}/${a.total})`],
        ["payable MAE, INR", a.payableMae?.toFixed(2) ?? "-"],
        ["payable within INR 1", `${a.payableWithin1}/${a.total}`],
        ["fraud false alarms on gold non-query claims", `${r.fraudFalseAlarms.flagged.length}/${r.fraudFalseAlarms.claims}`],
      ]),
    );
    if (r.fraudFalseAlarms.flagged.length) out.push(r.fraudFalseAlarms.flagged.map((s) => `- ${s}`).join("\n"));
  }
  out.push(
    "## Misses",
    r.misses.length ? table(["claim", "what", "expected", "got"], r.misses.map((m) => [m.claim, m.what, m.expected, m.got])) : "None.",
    "## Latency and cost",
    `End to end (submit to ready, ${r.latencyMs.claims} claims): p50 ${r.latencyMs.p50 ?? "-"} ms, p95 ${r.latencyMs.p95 ?? "-"} ms.`,
    r.cost
      ? `LLM cost: INR ${r.cost.meanInr.toFixed(3)} per claim (max ${r.cost.maxInr.toFixed(3)}, total ${r.cost.totalInr.toFixed(2)} over ${r.cost.claims}).`
      : "LLM cost per claim: not available (needs DATABASE_URL and recorded llm_calls).",
  );
  if (r.steps.length) out.push(table(["step", "count", "p50 ms", "p95 ms"], r.steps.map((s) => [s.step, s.count, s.p50Ms, s.p95Ms])));
  if (r.beforeAfter.length) {
    const show = (o?: { payable_amount: number; decision?: string; claim_type?: string }) =>
      o ? [o.claim_type, o.payable_amount, o.decision].filter((v) => v !== undefined).join(" ") : "-";
    out.push(
      "## M7 before and after",
      `"Before" is the rules engine forced to v1_pre_2027 on: ${[...new Set(r.beforeAfter.map((b) => b.source))].join(" and ")}. "After" is the hook result.`,
      table(
        ["case", "description", "before", "hand-computed before", "after", "expected after"],
        r.beforeAfter.map((b) => [b.claim, b.label, show(b.before), show(b.expectedBefore), show(b.after), show(b.expectedAfter)]),
      ),
    );
  }
  const unlabelled = r.claims.filter((c) => c.group === "unlabelled");
  if (unlabelled.length) {
    out.push(
      "## Claims without gold (check by hand)",
      table(
        ["claim", "decision", "payable", "type", "billed", "patient", "admitted", "discharged", "diagnosis", "flags"],
        unlabelled.map(({ id, result, error }) =>
          result
            ? [id, result.decision, result.payable_amount, result.claim_type, result.fields.total_billed, result.fields.patient_name,
                result.fields.admission_date, result.fields.discharge_date, result.fields.diagnosis, result.fraud_flags.join(", ") || "-"]
            : [id, error, "-", "-", "-", "-", "-", "-", "-", "-"],
        ),
      ),
    );
  }
  return `${out.join("\n\n")}\n`;
}
