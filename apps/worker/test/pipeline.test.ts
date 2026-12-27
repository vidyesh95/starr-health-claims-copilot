import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claimFiles, claims, createDb, llmCalls } from "@starr/db";
import { adjudicate } from "@starr/rules-engine";
import { createLocalStorage } from "@starr/storage";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { explainClauses } from "../src/citations.ts";
import type { ExtractedPage } from "../src/extraction/types.ts";
import { processClaim, type PipelineContext } from "../src/pipeline.ts";
import { extracted, fakeCore, fakeLlm, policy } from "./fakes.ts";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("processClaim", () => {
  const { db, pool } = createDb(url ?? "postgres://unused");
  let root: string;
  let ctx: PipelineContext;
  const pdf = Buffer.from("%PDF-1.7 test");

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url)) });
    root = await mkdtemp(join(tmpdir(), "starr-worker-"));
    ctx = {
      db, storage: createLocalStorage(root), llm: fakeLlm(), core: fakeCore,
      download: async () => ({ data: pdf, contentType: null }), extract: reading(extracted({ bill: unique() })),
    };
  });
  afterAll(async () => {
    await pool.end();
    await rm(root, { recursive: true, force: true });
  });

  const unique = () => Math.random().toString(36).slice(2);
  const reading = (claim: ReturnType<typeof extracted>): PipelineContext["extract"] => async ({ files }) => ({
    claim, warnings: [], pages: files.map((f) => page(f.fileId, { pageType: "bill" } as never)),
  });
  const page = (fileId: string, read: ExtractedPage["reading"]): ExtractedPage => ({
    fileId, fileName: "a", pageNumber: 1, image: { jpeg: new Uint8Array([1]), width: 1, height: 1, perceptualHash: "0" },
    pageType: "other", duplicateOf: null, reading: read, readBy: null, ocr: [],
  });

  async function seed(over: Partial<typeof claims.$inferInsert> = {}) {
    const [claim] = await db.insert(claims).values({ externalId: `W-${Math.random()}`, policyNumber: "P", source: "eval", ...over }).returning();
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
    expect(await row(id)).toMatchObject({ status: "ready", adjudication: { decision: "approve", payableAmount: 10000 }, ruleVersion: "v1_pre_2027" });
    expect((await db.select().from(llmCalls).where(eq(llmCalls.claimId, id)))).toHaveLength(1);
  });

  it("flags only the later of two claims with one bill, whichever finishes first", async () => {
    const bill = unique();
    const run = (id: string, hospital: string) => processClaim({ ...ctx, extract: reading(extracted({ bill, hospital })) }, id);
    const flags = async (id: string) => (await row(id)).adjudication!.fraudSignals.map((s) => s.flag);
    const first = await seed({ createdAt: new Date(Date.now() - 60_000) });
    const second = await seed();
    await run(second, "Lotus Hospital");
    expect(await flags(second)).toEqual([]);
    await run(first, "Lotus Hospita1"); // one misread letter
    expect(await flags(first)).toEqual([]);
    expect(await flags(second)).toEqual(["duplicate_bill"]);
    expect(await row(second)).toMatchObject({ adjudication: { decision: "query", payableAmount: 10000 } });
    // Same number and amount at an unrelated hospital is a coincidence.
    const third = await seed();
    await run(third, "Sunrise Clinic");
    expect(await flags(third)).toEqual([]);
  });

  it("sends a claim with an unread page to an officer", async () => {
    const id = await seed();
    const [file] = await db.select().from(claimFiles).where(eq(claimFiles.claimId, id));
    const claim = extracted({ bill: unique() });
    await processClaim({ ...ctx, extract: async () => ({ claim, pages: [page(file!.id, null)], warnings: [] }) }, id);
    expect((await row(id)).adjudication).toMatchObject({ decision: "query", payableAmount: 10000 });
  });

  it("sends a claim to an officer when one file gave no pages at all", async () => {
    const id = await seed();
    await db.insert(claimFiles).values({ claimId: id, position: 1, sourceUrl: "https://example.com/b", fileName: "b" });
    const claim = extracted({ bill: unique() });
    await processClaim({ ...ctx, extract: async ({ files }) => ({ claim, warnings: [], pages: [page(files[0]!.fileId, { pageType: "bill" } as never)] }) }, id);
    expect((await row(id)).adjudication).toMatchObject({ decision: "query", reasons: expect.arrayContaining(["Pages that could not be read: 1"]) });
  });

  it("takes an unknown network status from the hospital's other claims unless they disagree", async () => {
    const hospital = `Hospital ${unique()}`;
    const run = async (network: boolean | null) => {
      const id = await seed({ network });
      await processClaim({ ...ctx, extract: reading(extracted({ bill: unique(), hospital, admission: "2027-02-01" })) }, id);
      return row(id);
    };
    expect((await run(null)).network).toBeNull();
    await run(false);
    expect(await run(null)).toMatchObject({ network: false, adjudication: { network: false, copayPercent: 15 } });
    await run(true);
    expect((await run(null)).network).toBeNull();
  });

  it("sends a claim with an unknown policy to an officer", async () => {
    const id = await seed({ policyNumber: "MISSING" });
    await processClaim(ctx, id);
    expect(await row(id)).toMatchObject({ status: "ready", policy: null, adjudication: { decision: "query", payableAmount: 0 } });
  });

  it("keeps the rule version saved with the claim", async () => {
    const id = await seed({ ruleVersion: "v1_pre_2027", network: false });
    await processClaim({ ...ctx, extract: reading(extracted({ bill: unique(), admission: "2027-01-01" })) }, id);
    expect((await row(id)).adjudication).toMatchObject({ ruleVersion: "v1_pre_2027", copayPercent: 0 });
  });

  it("does not repeat extraction when a later step is retried", async () => {
    const id = await seed();
    let reads = 0;
    const read = reading(extracted({ bill: unique() }))!;
    const counting: PipelineContext["extract"] = (input) => { reads++; return read(input); };
    const down = { getPolicy: async () => { throw new Error("core down"); } };
    await expect(processClaim({ ...ctx, extract: counting, core: down }, id)).rejects.toThrow("core down");
    await processClaim({ ...ctx, extract: counting }, id);
    expect(reads).toBe(1);
    expect((await row(id)).status).toBe("ready");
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

describe("explainClauses", () => {
  const claim = extracted();
  const adjudication = adjudicate({ claim, policy, network: true });
  const explain = async (text: string) => (await explainClauses(fakeLlm(text), "smart", claim, adjudication, () => {}))[0]!;

  it("keeps wording that uses known numbers", async () => {
    expect(await explain("INR 500 for the admission kit is not payable.")).toMatchObject({
      clause: "5.1", explanation: "INR 500 for the admission kit is not payable.", policyQuote: expect.stringContaining("admission kit"),
    });
  });

  it("drops wording that introduces a number", async () => {
    expect((await explain("INR 7,250 was deducted.")).explanation).toBe("Non-payable item (clause 5.1)");
  });
});
