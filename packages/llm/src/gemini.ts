import { z } from "zod";
import { costInr } from "./pricing.ts";
import { LlmError, type JsonRequest, type LlmAdapter, type LlmCall, type LlmRequest, type LlmResult } from "./types.ts";

export interface GeminiOptions {
  apiKey?: string;
  usdInr?: number;
  baseUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Requests in flight at once across everything sharing this adapter. */
  maxConcurrent?: number;
}

const responseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
    })
    .optional(),
});

const quotaError = z.object({
  error: z.object({
    details: z
      .array(
        z.object({
          retryDelay: z.string().optional(),
          violations: z.array(z.object({ quotaId: z.string().optional(), quotaValue: z.string().optional() })).optional(),
        }),
      )
      .optional(),
  }),
});

/** Quota name and server-requested wait from a 429 body. Never includes request content. */
async function rateLimit(response: Response): Promise<LlmError> {
  const body = quotaError.safeParse(await response.json().catch(() => null));
  const details = body.success ? (body.data.error.details ?? []) : [];
  const violation = details.flatMap((d) => d.violations ?? [])[0];
  const delay = parseFloat(details.find((d) => d.retryDelay)?.retryDelay ?? "");
  const quota = violation?.quotaId ? ` ${violation.quotaId}=${violation.quotaValue ?? "?"}` : "";
  const error = new LlmError("http", `HTTP 429${quota}`, 429);
  if (Number.isFinite(delay)) error.retryAfterMs = delay * 1000;
  error.quotaExhausted = details.some((d) => d.violations?.some((v) => v.quotaId?.includes("PerDay")));
  return error;
}

const DEFAULT_TIMEOUT_MS = 45_000;
const DEFAULT_ATTEMPTS = 4;
/** How long a model with a spent daily quota is skipped before it is tried again. */
const EXHAUSTED_MS = 60_000;

export class GeminiAdapter implements LlmAdapter {
  readonly #apiKey: string;
  readonly #usdInr: number;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;
  /** A rate-limited model is left alone by every caller until this time. */
  readonly #pausedUntil = new Map<string, number>();
  readonly #exhaustedUntil = new Map<string, number>();
  readonly #waiting: (() => void)[] = [];
  #free: number;

  constructor(options: GeminiOptions = {}) {
    const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) throw new LlmError("config", "GEMINI_API_KEY is not set");
    this.#apiKey = apiKey;
    const rate = options.usdInr ?? Number(process.env.USD_INR || 90);
    this.#usdInr = Number.isFinite(rate) && rate > 0 ? rate : 90;
    this.#baseUrl = options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    this.#fetch = options.fetch ?? fetch;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#free = options.maxConcurrent ?? 6;
  }

  async #slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free++;
    }
  }

  generateJson<T>(request: JsonRequest<T>): Promise<LlmResult<T>> {
    const { $schema: _, ...jsonSchema } = z.toJSONSchema(request.schema);
    return this.#run(
      request,
      { responseMimeType: "application/json", responseJsonSchema: jsonSchema },
      (text) => {
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new LlmError("invalid_output", "response is not JSON");
        }
        const parsed = request.schema.safeParse(json);
        if (!parsed.success) {
          // Paths only: messages could echo document text.
          const paths = parsed.error.issues.slice(0, 3).map((i) => i.path.join("."));
          throw new LlmError("invalid_output", `response fails the schema at ${paths.join(", ")}`);
        }
        return parsed.data;
      },
    );
  }

  generateText(request: LlmRequest): Promise<LlmResult<string>> {
    return this.#run(request, {}, (text) => text);
  }

  async #run<T>(
    request: LlmRequest,
    generationConfig: Record<string, unknown>,
    parse: (text: string) => T,
  ): Promise<LlmResult<T>> {
    const calls: LlmCall[] = [];
    const attempts = request.maxAttempts ?? DEFAULT_ATTEMPTS;
    const deadline = request.deadlineMs === undefined ? Infinity : Date.now() + request.deadlineMs;
    const body = JSON.stringify({
      ...(request.system ? { systemInstruction: { parts: [{ text: request.system }] } } : {}),
      contents: [
        {
          role: "user",
          parts: [
            ...(request.images ?? []).map((image) => ({
              inlineData: { mimeType: image.mimeType, data: Buffer.from(image.data).toString("base64") },
            })),
            { text: request.prompt },
          ],
        },
      ],
      generationConfig: {
        ...generationConfig,
        ...(request.thinkingLevel ? { thinkingConfig: { thinkingLevel: request.thinkingLevel } } : {}),
      },
    });

    let failure = new LlmError("timeout", "deadline passed before the first attempt");
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if ((this.#exhaustedUntil.get(request.model) ?? 0) > Date.now()) {
        failure = new LlmError("http", "HTTP 429 (daily quota spent)", 429);
        failure.quotaExhausted = true;
        break;
      }
      const pause = (this.#pausedUntil.get(request.model) ?? 0) - Date.now();
      if (pause > 0) {
        if (Date.now() + pause >= deadline) {
          failure = new LlmError("http", "HTTP 429 (model paused)", 429);
          break;
        }
        await this.#sleep(pause);
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const started = Date.now();
      const call: LlmCall = {
        model: request.model,
        purpose: request.purpose ?? "generate",
        inputTokens: 0,
        outputTokens: 0,
        costInr: 0,
        latencyMs: 0,
        ok: false,
      };
      try {
        // Time spent queuing for a slot is not part of the call's latency.
        let sent = started;
        const response = await this.#slot(() => {
          sent = Date.now();
          return this.#send(request.model, body, Math.min(request.timeoutMs ?? DEFAULT_TIMEOUT_MS, deadline - sent));
        });
        call.latencyMs = response.recordedLatencyMs ?? Date.now() - sent;
        const usage = response.data.usageMetadata;
        call.inputTokens = usage?.promptTokenCount ?? 0;
        call.outputTokens = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
        call.costInr = costInr(request.model, call.inputTokens, call.outputTokens, this.#usdInr);
        const candidate = response.data.candidates?.[0];
        const text = (candidate?.content?.parts ?? [])
          .filter((part) => !part.thought)
          .map((part) => part.text ?? "")
          .join("");
        if (!text || (candidate?.finishReason && candidate.finishReason !== "STOP")) {
          throw new LlmError("invalid_output", `no complete answer (${candidate?.finishReason ?? "empty"})`);
        }
        const value = parse(text);
        call.ok = true;
        calls.push(call);
        request.onCall?.(call);
        const sum = (pick: (c: LlmCall) => number) => calls.reduce((total, c) => total + pick(c), 0);
        return {
          value,
          model: request.model,
          inputTokens: sum((c) => c.inputTokens),
          outputTokens: sum((c) => c.outputTokens),
          costInr: sum((c) => c.costInr),
          latencyMs: sum((c) => c.latencyMs),
          calls,
        };
      } catch (error) {
        failure = error instanceof LlmError ? error : new LlmError("network", "request failed");
        call.latencyMs ||= Date.now() - started;
        call.error = failure.message;
        calls.push(call);
        request.onCall?.(call);
        const exponential = 1000 * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
        const backoff = Math.min(failure.retryAfterMs ?? exponential, 60_000) + (failure.status === 429 ? Math.random() * 2000 : 0);
        if (failure.quotaExhausted) this.#exhaustedUntil.set(request.model, Date.now() + EXHAUSTED_MS);
        else if (failure.status === 429) this.#pausedUntil.set(request.model, Date.now() + backoff);
        if (!failure.retryable || attempt === attempts) break;
        if (Date.now() + backoff >= deadline) break;
        await this.#sleep(backoff);
      }
    }
    failure.calls = calls;
    throw failure;
  }

  async #send(model: string, body: string, timeoutMs: number) {
    let response: Response;
    let payload: unknown;
    try {
      response = await this.#fetch(`${this.#baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.#apiKey },
        body,
        signal: AbortSignal.timeout(Math.max(1, Math.round(timeoutMs))),
      });
      if (!response.ok) {
        if (response.status === 429) throw await rateLimit(response);
        await response.body?.cancel();
        throw new LlmError("http", `HTTP ${response.status}`, response.status);
      }
      payload = await response.json();
    } catch (error) {
      if (error instanceof LlmError) throw error;
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new LlmError("timeout", "request timed out");
      throw new LlmError("network", "request failed");
    }
    const data = responseSchema.safeParse(payload);
    if (!data.success) throw new LlmError("invalid_output", "unexpected response shape");
    const recorded = response.headers.get("x-recorded-latency-ms");
    return { data: data.data, recordedLatencyMs: recorded ? Number(recorded) : undefined };
  }
}
