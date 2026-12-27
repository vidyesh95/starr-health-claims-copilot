import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { EVALS_DIR, loadItems, SETS, type SetName } from "./cases.ts";
import type { Telemetry } from "./db.ts";
import { serveFiles } from "./files.ts";
import { buildReport, toMarkdown } from "./report.ts";
import { runClaims } from "./runner.ts";

const USAGE = `pnpm eval [options]
  --base-url <url>        API under test (default http://localhost:8080)
  --set <name>            ${SETS.join("|")} (default gold)
  --files-base-url <url>  where the target fetches documents; default is a local server,
                          which needs ALLOW_PRIVATE_DOWNLOADS=true on the target
  --files-host <host>     name the target uses for the local server (default 127.0.0.1)
  --files-port <port>     local server port (default random)
  --concurrency <n>       claims in flight (default 4)
  --run-id <id>           claim id prefix (default from the clock)
  --timeout <seconds>     per claim (default 300)
  --poll-ms <ms>          status poll interval (default 1000)
  --out <dir>             report directory (default evals/results)
Every run needs a fresh database: bills seen by an earlier run are flagged duplicate_bill.
Exit codes: 0 gates passed, 1 a gate failed, 2 the run is invalid or could not start.`;

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { values } = parseArgs({
    args: argv.filter((a) => a !== "--"),
    options: {
      "base-url": { type: "string", default: "http://localhost:8080" },
      set: { type: "string", default: "gold" },
      "files-base-url": { type: "string" },
      "files-host": { type: "string", default: "127.0.0.1" },
      "files-port": { type: "string", default: "0" },
      concurrency: { type: "string", default: "4" },
      "run-id": { type: "string", default: `ev${Date.now().toString(36)}` },
      timeout: { type: "string", default: "300" },
      "poll-ms": { type: "string", default: "1000" },
      out: { type: "string", default: join(EVALS_DIR, "results") },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) return console.log(USAGE), 0;
  const set = values.set as SetName;
  const concurrency = Number(values.concurrency);
  const timeoutMs = Number(values.timeout) * 1000;
  const pollMs = Number(values["poll-ms"]);
  if (!SETS.includes(set)) throw new Error(`Unknown set "${values.set}"\n${USAGE}`);
  if (!Number.isInteger(concurrency) || concurrency < 1 || !(timeoutMs > 0) || !(pollMs > 0)) {
    throw new Error(`Bad --concurrency, --timeout or --poll-ms\n${USAGE}`);
  }

  const items = loadItems(set);
  const runId = values["run-id"];
  const server = values["files-base-url"]
    ? null
    : await serveFiles(items.flatMap((i) => i.files), values["files-host"], Number(values["files-port"]));
  const startedAt = new Date().toISOString();
  let outcomes;
  try {
    console.log(`run ${runId}: ${items.length} claims against ${values["base-url"]}`);
    outcomes = await runClaims(items, {
      baseUrl: values["base-url"],
      filesBaseUrl: values["files-base-url"] ?? server!.url,
      runId, concurrency, timeoutMs, pollMs,
      onDone: (o) => console.log(`  ${o.item.id}: ${o.result ? `${o.result.decision} ${o.result.payable_amount}` : o.error} (${o.latencyMs} ms)`),
    });
  } finally {
    await server?.close();
  }

  let telemetry: Telemetry | null = null;
  const notes: string[] = [];
  if (env.DATABASE_URL) {
    try {
      const { readTelemetry } = await import("./db.ts");
      telemetry = await readTelemetry(env.DATABASE_URL, outcomes.map((o) => o.claimId));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      notes.push(`Database telemetry unavailable: ${reason}`);
      console.warn(notes.at(-1));
    }
  } else notes.push("DATABASE_URL not set: no cost or per-step latency.");

  const report = buildReport({ set, runId, baseUrl: values["base-url"], startedAt }, outcomes, telemetry, notes);
  mkdirSync(values.out, { recursive: true });
  writeFileSync(join(values.out, `${set}.json`), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(values.out, `${set}.md`), toMarkdown(report));
  for (const g of report.gates) console.log(`${g.passed ? "PASS" : "FAIL"} ${g.name}: ${g.detail}`);
  console.log(`report: ${join(values.out, `${set}.md`)}`);
  if (report.staleDatabase.length) {
    console.error(`INVALID RUN: the database was not fresh. Reset it and run again.\n  ${report.staleDatabase.join("\n  ")}`);
    return 2;
  }
  return report.gates.every((g) => g.passed) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 2;
    },
  );
}
