import { claimPages, type Db } from "@starr/db";
import type { LlmAdapter } from "@starr/llm";
import type { Storage } from "@starr/storage";
import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { type AuthConfig, authRoutes, originCheck, rateLimiter, requireSession } from "../auth.ts";
import type { EnqueueClaim } from "../queue.ts";
import { decide, decisionRequestSchema, networkSchema, setNetwork, WorkbenchError } from "../services/workbench-actions.ts";
import { chat, chatRequestSchema } from "../services/workbench-chat.ts";
import { coreService } from "../services/workbench-core.ts";
import { getClaimDetail, getMetrics, listClaims, listFiltersSchema } from "../services/workbench-queries.ts";
import { MAX_UPLOAD_BYTES, uploadClaim, uploadFieldsSchema } from "../services/workbench-upload.ts";
import type { SoapCoreClient } from "@starr/soap-core";

export interface WorkbenchDeps {
  auth: AuthConfig;
  storage: Storage;
  /** Created on first use, so the API starts without model or core credentials. */
  llm: () => LlmAdapter;
  soap?: () => SoapCoreClient;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new WorkbenchError(400, result.error.issues[0]?.message ?? "invalid request");
  return result.data;
}

const json = async <T>(c: Context, schema: z.ZodType<T>) => parse(schema, await c.req.json().catch(() => undefined));
const smallBody = bodyLimit({ maxSize: 16 * 1024 });

export function workbenchRoutes(db: Db, enqueue: EnqueueClaim, { auth, storage, llm, soap }: WorkbenchDeps) {
  const core = coreService(db, soap);
  const chatLimit = rateLimiter(20, 60_000);

  const detail = async (c: Context, claimId: string) => {
    const data = await getClaimDetail(db, claimId);
    return data ? c.json({ ...data, ...core.state(claimId) }) : c.json({ error: "claim not found" }, 404);
  };

  const app = new Hono()
    .use("*", async (c, next) => {
      await next();
      c.header("x-content-type-options", "nosniff");
      if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store");
    })
    .use("*", originCheck(auth.publicBaseUrl))
    .route("/auth", authRoutes(auth));

  const api = new Hono<{ Variables: { officer: string } }>()
    .use("*", requireSession(auth))
    .get("/claims", async (c) => c.json(await listClaims(db, parse(listFiltersSchema, c.req.query()))))
    .get("/metrics", async (c) => c.json(await getMetrics(db)))
    .get("/claims/:id", (c) => detail(c, c.req.param("id")))
    .get("/pages/:id/image", async (c) => {
      const id = c.req.param("id");
      const [page] = z.uuid().safeParse(id).success
        ? await db.select({ imageKey: claimPages.imageKey }).from(claimPages).where(eq(claimPages.id, id))
        : [];
      if (!page) return c.json({ error: "page not found" }, 404);
      let data: Buffer;
      try {
        data = await storage.get(page.imageKey);
      } catch {
        return c.json({ error: "page image is missing from storage" }, 404);
      }
      return c.body(new Uint8Array(data), 200, {
        "content-type": data[0] === 0x89 ? "image/png" : "image/jpeg",
        "cache-control": "private, max-age=3600",
      });
    })
    .post(
      "/claims",
      bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => c.json({ error: "upload is larger than 60 MB" }, 413) }),
      async (c) => {
        const form = await c.req.formData().catch(() => undefined);
        if (!form) throw new WorkbenchError(400, "expected a multipart upload");
        const fields = parse(uploadFieldsSchema, {
          policyNumber: form.get("policyNumber") ?? "",
          network: form.get("network") ?? undefined,
        });
        const files = form.getAll("files").flatMap((f) => (typeof f === "string" ? [] : [f]));
        return c.json(await uploadClaim(db, storage, enqueue, { ...fields, files }, c.get("officer")), 201);
      },
    )
    .post("/claims/:id/network", smallBody, async (c) => {
      const id = c.req.param("id");
      const { network } = await json(c, networkSchema);
      if (core.state(id).coreBusy) throw new WorkbenchError(409, "wait for the core system call to finish");
      await setNetwork(db, id, network, c.get("officer"));
      return detail(c, id);
    })
    .post("/claims/:id/decision", smallBody, async (c) => {
      const id = c.req.param("id");
      const request = await json(c, decisionRequestSchema);
      if (core.state(id).coreBusy) throw new WorkbenchError(409, "wait for the core system call to finish");
      await decide(db, id, request, c.get("officer"));
      return detail(c, id);
    })
    .post("/claims/:id/push", async (c) => {
      await core.push(c.req.param("id"), c.get("officer"));
      return c.json({ started: true }, 202);
    })
    .post("/claims/:id/reconcile", async (c) => {
      await core.reconcile(c.req.param("id"), c.get("officer"));
      return c.json({ started: true }, 202);
    })
    .post("/claims/:id/chat", smallBody, async (c) => {
      const { question } = await json(c, chatRequestSchema);
      if (!chatLimit(c.get("officer"))) throw new WorkbenchError(429, "too many questions, wait a minute");
      return c.json(await chat(db, llm, c.req.param("id"), question));
    });

  app.route("/", api);
  app.onError((error, c) => {
    if (error instanceof WorkbenchError) return c.json({ error: error.message }, error.status);
    console.error(`${c.req.method} ${c.req.path}`, error);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
