import { serve } from "@hono/node-server";
import { createDb } from "@starr/db";
import { createApp } from "./app.ts";
import { startQueue } from "./queue.ts";

const { db, pool } = createDb();
pool.on("error", (error) => console.error("database pool", error));
const { boss, enqueue } = await startQueue(process.env.DATABASE_URL!);

const app = createApp({
  db,
  enqueue,
  enableEvalHook: process.env.ENABLE_EVAL_HOOK === "true",
  publicBaseUrl: process.env.PUBLIC_BASE_URL || undefined,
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
