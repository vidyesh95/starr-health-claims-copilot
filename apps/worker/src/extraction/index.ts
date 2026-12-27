import { LlmError, MODELS, type LlmCall, type ThinkingLevel } from "@starr/llm";
import { findRepeats } from "./bills.ts";
import { rasterize as defaultRasterize } from "./images.ts";
import { mergeClaim } from "./merge.ts";
import { tesseract } from "./ocr.ts";
import { FIRST_PROMPT, pageSchema, REREAD_PROMPT, SYSTEM } from "./page-schema.ts";
import { toReading } from "./reading.ts";
import { findProblems, reconcile, type Problem } from "./verify.ts";
import type { ExtractClaimInput, ExtractedPage, ExtractionResult, ExtractionWarning, PageReading } from "./types.ts";

export * from "./types.ts";
export { rasterize, detectKind } from "./images.ts";
export { tesseract } from "./ocr.ts";

const MAX_REREADS = 8;
const ESCALATION_MS = 25_000;

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(size, queue.length)) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
}

export async function extractClaim(input: ExtractClaimInput): Promise<ExtractionResult> {
  const { files, llm, onProgress, onLlmCall, concurrency = 6, escalationMs = ESCALATION_MS } = input;
  const rasterize = input.rasterize ?? defaultRasterize;
  const ocr = input.ocr ?? tesseract;
  const warnings: ExtractionWarning[] = [];
  /** Stronger models that have already failed for this claim. */
  const unavailable = new Set<string>();
  const record = (call: LlmCall) => onLlmCall?.(call);

  await onProgress?.({ step: "rasterize", percent: 5 });
  const pages: ExtractedPage[] = [];
  for (const file of files) {
    try {
      const images = await rasterize(file);
      images.forEach((image, i) =>
        pages.push({
          fileId: file.fileId,
          fileName: file.fileName,
          pageNumber: i + 1,
          image,
          pageType: "other",
          duplicateOf: null,
          reading: null,
          readBy: null,
          ocr: [],
        }),
      );
    } catch (error) {
      const reason = error instanceof Error && !("cmd" in error) ? error.message : "conversion failed";
      warnings.push({ code: "file_unreadable", message: reason, fileId: file.fileId });
    }
  }
  if (!pages.length) throw new Error("no readable pages in the claim files");

  const read = async (
    page: ExtractedPage,
    options: {
      model: string;
      prompt: string;
      purpose: string;
      thinkingLevel: ThinkingLevel;
      timeoutMs: number;
      deadlineMs?: number;
      maxAttempts: number;
    },
  ) => {
    const result = await llm.generateJson({
      ...options,
      system: SYSTEM,
      images: [{ mimeType: "image/jpeg", data: page.image.jpeg }],
      schema: pageSchema,
      onCall: record,
    });
    return toReading(result.value);
  };
  const lite = { model: MODELS.fast, thinkingLevel: "minimal" as const, timeoutMs: 40_000, maxAttempts: 6 };

  /** Stronger models under one shared time limit; null when neither answers. */
  const escalate = async (page: ExtractedPage, prompt: string) => {
    const deadline = Date.now() + escalationMs;
    for (const [model, share] of [[MODELS.escalation, 0.6], [MODELS.backup, 1]] as const) {
      const remaining = deadline - Date.now();
      if (unavailable.has(model) || remaining < 3000) continue;
      try {
        const limit = Math.round(remaining * share);
        const reading = await read(page, {
          model,
          prompt,
          purpose: "page_escalate",
          thinkingLevel: "low",
          timeoutMs: limit,
          deadlineMs: limit,
          maxAttempts: 1,
        });
        return { reading, model };
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        if (error.kind !== "invalid_output") unavailable.add(model);
      }
    }
    return null;
  };

  let done = 0;
  let quotaSpent = false;
  let ocrFailed = false;
  await pool(pages, concurrency, async (page) => {
    const [words] = await Promise.all([
      ocr(page.image).catch(() => {
        ocrFailed = true;
        return [];
      }),
      read(page, { ...lite, prompt: FIRST_PROMPT, purpose: "page_extract" })
        .then((reading) => {
          page.reading = reading;
          page.readBy = lite.model;
        })
        .catch(async (error: unknown) => {
          if (!(error instanceof LlmError) || error.kind === "config") throw error;
          quotaSpent ||= error.quotaExhausted;
          const fallback = await escalate(page, FIRST_PROMPT);
          page.reading = fallback?.reading ?? null;
          page.readBy = fallback?.model ?? null;
        }),
    ]);
    page.ocr = words;
    page.pageType = page.reading?.pageType ?? "other";
    if (!page.reading) {
      warnings.push({
        code: "page_unread",
        message: "no model could read this page",
        fileId: page.fileId,
        pageNumber: page.pageNumber,
      });
    }
    await onProgress?.({ step: "read", percent: 10 + Math.round((++done / pages.length) * 60) });
  });
  if (ocrFailed) warnings.push({ code: "ocr_unavailable", message: "tesseract failed; amounts have one reader" });
  if (pages.every((p) => !p.reading)) {
    throw new Error(quotaSpent ? "the model provider's daily quota is spent" : "no page could be read by any model");
  }

  const markRepeats = () => {
    for (const page of pages) page.duplicateOf = null;
    const repeats = findRepeats(pages);
    for (const { page, original } of repeats) {
      page.duplicateOf = { fileId: original.fileId, pageNumber: original.pageNumber };
    }
    return repeats;
  };
  markRepeats();

  await onProgress?.({ step: "verify", percent: 72 });
  const suspects = [...new Set(findProblems(pages).map((p: Problem) => p.page))].slice(0, MAX_REREADS);
  await pool(suspects, concurrency, async (page) => {
    const first = page.reading;
    if (!first) return;
    let second: { reading: PageReading; model: string } | null = await escalate(page, REREAD_PROMPT);
    if (!second) {
      warnings.push({
        code: "escalation_unavailable",
        message: "stronger models unavailable; re-read with the fast model",
        fileId: page.fileId,
        pageNumber: page.pageNumber,
      });
      try {
        second = { reading: await read(page, { ...lite, prompt: REREAD_PROMPT, purpose: "page_reread" }), model: lite.model };
      } catch (error) {
        if (!(error instanceof LlmError)) throw error;
        return;
      }
    }
    const merged = reconcile(page, first, second.reading, second.model !== lite.model);
    page.reading = merged.reading;
    page.pageType = merged.reading.pageType;
    if (merged.usedSecond) page.readBy = second.model;
    warnings.push(...merged.disagreements);
  });

  await onProgress?.({ step: "merge", percent: 90 });
  for (const { page } of markRepeats()) {
    warnings.push({
      code: "repeated_page",
      message: "page repeats another bill page and is counted once",
      fileId: page.fileId,
      pageNumber: page.pageNumber,
    });
  }
  // Whatever is still wrong after independent reads is reported, not repaired.
  const seen = new Set<string>();
  for (const { code, message, page } of findProblems(pages)) {
    const key = `${code}|${message}|${page.fileId}|${page.pageNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push({ code, message, fileId: page.fileId, pageNumber: page.pageNumber });
  }
  const claim = mergeClaim(pages);
  await onProgress?.({ step: "done", percent: 100 });
  return { pages, claim, warnings };
}
