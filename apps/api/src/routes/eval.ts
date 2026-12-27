import { evalClaimRequestSchema } from "@starr/contracts";
import type { Db } from "@starr/db";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { EnqueueClaim } from "../queue.ts";
import { submitEvalClaim } from "../services/claims.ts";
import { getEvalStatus } from "../services/status.ts";

export interface EvalDeps {
  db: Db;
  enqueue: EnqueueClaim;
  /** Origin used for absolute status URLs; relative when unset. */
  publicBaseUrl?: string;
}

function isHttpUrl(value: string): boolean {
  const url = URL.parse(value);
  return url?.protocol === "http:" || url?.protocol === "https:";
}

export function evalRoutes({ db, enqueue, publicBaseUrl }: EvalDeps) {
  const base = publicBaseUrl?.replace(/\/+$/, "") ?? "";
  return new Hono()
    .post("/claims", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
      const parsed = evalClaimRequestSchema.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
        return c.json({ error: "invalid request", issues }, 400);
      }
      const { claim_id, policy_number, files } = parsed.data;
      // "." and ".." cannot survive URL normalisation; NUL cannot be stored.
      if (claim_id === "." || claim_id === ".." || [claim_id, policy_number, ...files].some((v) => v.includes("\0"))) {
        return c.json({ error: "invalid request", issues: [{ path: "claim_id", message: "unsupported characters" }] }, 400);
      }
      if (!files.every(isHttpUrl)) {
        return c.json({ error: "invalid request", issues: [{ path: "files", message: "files must be http(s) URLs" }] }, 400);
      }
      await submitEvalClaim(db, enqueue, parsed.data);
      return c.json({ status_url: `${base}/api/eval/claims/${encodeURIComponent(claim_id)}/status` });
    })
    .get("/claims/:id/status", async (c) => {
      const status = await getEvalStatus(db, c.req.param("id"));
      return status ? c.json(status) : c.json({ error: "claim not found" }, 404);
    });
}
