import { Hono } from "hono";
import { evalRoutes, type EvalDeps } from "./routes/eval.ts";
import { healthRoutes } from "./routes/health.ts";

export interface AppDeps extends EvalDeps {
  enableEvalHook: boolean;
}

export function createApp(deps: AppDeps) {
  const app = new Hono();
  app.route("/", healthRoutes(deps.db));
  if (deps.enableEvalHook) app.route("/api/eval", evalRoutes(deps));
  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((error, c) => {
    console.error(`${c.req.method} ${c.req.path}`, error);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
