import type { Db } from "@starr/db";
import { sql } from "drizzle-orm";
import { Hono } from "hono";

export function healthRoutes(db: Db) {
  return new Hono().get("/healthz", async (c) => {
    try {
      await db.execute(sql`select 1`);
      return c.json({ ok: true });
    } catch (error) {
      console.error("health check failed", error);
      return c.json({ ok: false }, 503);
    }
  });
}
