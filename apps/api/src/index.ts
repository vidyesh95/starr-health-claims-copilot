import { serve } from "@hono/node-server";
import { createDb } from "@starr/db";
import { GeminiAdapter, type LlmAdapter } from "@starr/llm";
import { createLocalStorage } from "@starr/storage";
import { createApp } from "./app.ts";
import { authConfigFromEnv } from "./auth.ts";
import { startQueue } from "./queue.ts";

// Read first, so a missing production secret stops the start before anything opens.
const auth = authConfigFromEnv();
const { db, pool } = createDb();
pool.on("error", (error) => console.error("database pool", error));
const { boss, enqueue } = await startQueue(process.env.DATABASE_URL!);

let llm: LlmAdapter | undefined;
const app = createApp({
  db,
  enqueue,
  enableEvalHook: process.env.ENABLE_EVAL_HOOK === "true",
  publicBaseUrl: process.env.PUBLIC_BASE_URL || undefined,
  workbench: { auth, storage: createLocalStorage(), llm: () => (llm ??= new GeminiAdapter()) },
});
const server = serve({ fetch: app.fetch, port: Number(process.env.PORT) || 8080 }, ({ port }) =>
  console.log(`api listening on ${port}`),
);

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  await boss.stop();
  await pool.end();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
