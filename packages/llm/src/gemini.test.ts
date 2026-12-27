import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GeminiAdapter } from "./gemini.ts";
import { LlmError } from "./types.ts";

const reply = (text: string) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 500_000, thoughtsTokenCount: 500_000 },
    }),
  );

function adapter(responses: Response[]) {
  return new GeminiAdapter({
    apiKey: "test",
    usdInr: 90,
    sleep: async () => {},
    fetch: async () => responses.shift() ?? new Response("", { status: 500 }),
  });
}

const request = { model: "gemini-3.5-flash-lite", prompt: "p", schema: z.object({ a: z.number() }) };

describe("GeminiAdapter", () => {
  it("retries 503 and invalid JSON, and prices thinking tokens as output", async () => {
    const result = await adapter([new Response("", { status: 503 }), reply("nope"), reply('{"a":1}')]).generateJson(request);
    expect(result.value).toEqual({ a: 1 });
    expect(result.calls.map((c) => c.ok)).toEqual([false, false, true]);
    expect(result.calls[2]!.costInr).toBeCloseTo((0.3 + 2.5) * 90);
    expect(result.costInr).toBeCloseTo((0.3 + 2.5) * 180);
  });

  it("fails at once when the daily quota is spent, and skips the model for the next caller", async () => {
    const spent = () => new Response(JSON.stringify({ error: { details: [
      { violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaValue: "500" }] },
      { retryDelay: "77802s" },
    ] } }), { status: 429 });
    const gemini = adapter([spent(), reply('{"a":1}')]);
    const first = await gemini.generateJson(request).catch((e: unknown) => e as LlmError);
    expect(first).toMatchObject({ quotaExhausted: true, calls: { length: 1 } });
    const second = await gemini.generateJson(request).catch((e: unknown) => e as LlmError);
    expect(second).toMatchObject({ quotaExhausted: true, calls: { length: 0 } });
  });

  it("does not retry a client error", async () => {
    const error = await adapter([new Response("", { status: 400 })]).generateJson(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).calls).toHaveLength(1);
  });
});
