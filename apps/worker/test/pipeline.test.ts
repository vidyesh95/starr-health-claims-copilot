import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claimFiles, claims, createDb } from "@starr/db";
import { createLocalStorage } from "@starr/storage";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processClaim, type PipelineContext } from "../src/pipeline.ts";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("processClaim", () => {
  const { db, pool } = createDb(url ?? "postgres://unused");
  let root: string;
  let ctx: PipelineContext;
  const pdf = Buffer.from("%PDF-1.7 test");

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
    root = await mkdtemp(join(tmpdir(), "starr-worker-"));
    ctx = { db, storage: createLocalStorage(root), download: async () => ({ data: pdf, contentType: null }) };
  });
  afterAll(async () => {
    await pool.end();
    await rm(root, { recursive: true, force: true });
  });

  async function seed() {
    const [claim] = await db.insert(claims).values({ externalId: `W-${Math.random()}`, policyNumber: "P", source: "eval" }).returning();
    await db.insert(claimFiles).values({ claimId: claim!.id, position: 0, sourceUrl: "https://example.com/a", fileName: "a" });
    return claim!.id;
  }
  const row = async (id: string) => (await db.select().from(claims).where(eq(claims.id, id)))[0]!;

  it("stores files with a hash and marks the claim ready", async () => {
    const id = await seed();
    await processClaim(ctx, id);
    const [file] = await db.select().from(claimFiles).where(eq(claimFiles.claimId, id));
    expect(file).toMatchObject({ mimeType: "application/pdf", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await ctx.storage.get(file!.storageKey!)).toEqual(pdf);
    expect(await row(id)).toMatchObject({ status: "ready", adjudication: { decision: "query" } });
  });

  it("drops its writes when the claim is resubmitted mid-run", async () => {
    const id = await seed();
    await processClaim({
      ...ctx,
      download: async () => {
        await db.delete(claimFiles).where(eq(claimFiles.claimId, id));
        await db.insert(claimFiles).values({ claimId: id, position: 0, sourceUrl: "https://example.com/b", fileName: "b" });
        await db.update(claims).set({ status: "queued" }).where(eq(claims.id, id));
        return { data: pdf, contentType: null };
      },
    }, id);
    expect(await row(id)).toMatchObject({ status: "queued", adjudication: null });
  });

  it("surfaces download errors without the query string", async () => {
    const id = await seed();
    await db.update(claimFiles).set({ sourceUrl: "https://example.com/a?sig=secret" }).where(eq(claimFiles.claimId, id));
    const failing = { ...ctx, download: async () => { throw new Error("HTTP 404"); } };
    await expect(processClaim(failing, id)).rejects.toThrow("Download failed for https://example.com/a: HTTP 404");
  });
});
