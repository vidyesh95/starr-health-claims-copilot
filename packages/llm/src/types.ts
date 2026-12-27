import type { z } from "zod";

export type ThinkingLevel = "minimal" | "low" | "medium" | "high";

export interface LlmImage {
  mimeType: "image/jpeg" | "image/png";
  data: Uint8Array;
}

/** One provider attempt, successful or not. Carries no prompt or document content. */
export interface LlmCall {
  model: string;
  purpose: string;
  inputTokens: number;
  /** Includes thinking tokens, which are billed as output. */
  outputTokens: number;
  costInr: number;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export interface LlmRequest {
  model: string;
  prompt: string;
  system?: string;
  images?: LlmImage[];
  thinkingLevel?: ThinkingLevel;
  /** Label for telemetry, e.g. "page_extract". */
  purpose?: string;
  /** Limit for one attempt. */
  timeoutMs?: number;
  /** Limit for all attempts and backoff together. */
  deadlineMs?: number;
  maxAttempts?: number;
  onCall?: (call: LlmCall) => void;
}

export interface JsonRequest<T> extends LlmRequest {
  schema: z.ZodType<T>;
}

export interface LlmResult<T> {
  value: T;
  model: string;
  /** Totals over every attempt, including failed ones. */
  inputTokens: number;
  outputTokens: number;
  costInr: number;
  latencyMs: number;
  calls: LlmCall[];
}

export interface LlmAdapter {
  generateJson<T>(request: JsonRequest<T>): Promise<LlmResult<T>>;
  generateText(request: LlmRequest): Promise<LlmResult<string>>;
}

export type LlmErrorKind = "config" | "http" | "timeout" | "network" | "invalid_output";

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly status: number | undefined;
  calls: LlmCall[] = [];
  /** Wait the provider asked for. */
  retryAfterMs: number | undefined;
  /** A daily allowance is spent, so waiting a minute cannot help. */
  quotaExhausted = false;

  constructor(kind: LlmErrorKind, message: string, status?: number) {
    super(message);
    this.name = "LlmError";
    this.kind = kind;
    this.status = status;
  }

  get retryable(): boolean {
    if (this.quotaExhausted) return false;
    if (this.kind === "http") return this.status === 429 || (this.status ?? 0) >= 500;
    return this.kind !== "config";
  }
}
