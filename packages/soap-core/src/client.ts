import { type Decision, type Plan, type Policy, policySchema } from "@starr/contracts";
import { request } from "undici";
import { buildEnvelope, child, type Fields, type Operation, optionalText, parseResponse, REDACTED, redact, text } from "./envelope.ts";
import {
  InvalidRequestError,
  SessionExpiredError,
  SoapConfigError,
  SoapError,
  SoapHttpError,
  SoapNetworkError,
  SoapProtocolError,
  SoapTimeoutError,
} from "./errors.ts";

export interface SoapCall {
  operation: Operation;
  latencyMs: number;
  attempts: number;
  /** "ok" or the SoapError code. */
  outcome: string;
  /** The session had expired on the server and the call was replayed after a new login. */
  sessionRetried: boolean;
}

export interface SoapClientOptions {
  baseUrl?: string;
  username?: string;
  password?: string;
  timeoutMs?: number;
  /** Total tries for busy, timeout, network and 5xx failures. */
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** Calls made on one session before renewing. The server allows 25. */
  maxCallsPerSession?: number;
  /** Session age at which to renew. The server allows 5 minutes. */
  sessionTtlMs?: number;
  /** Audit hook. Not awaited, and its failures are ignored. */
  onCall?: (call: SoapCall) => void | Promise<void>;
}

export interface SoapExchange {
  /** Redacted. */
  requestXml: string;
  /** Redacted. */
  responseXml: string;
}

export interface SubmitDecisionInput {
  externalClaimId: string;
  decision: Decision;
  /** Whole rupees. */
  payableAmount: number;
  remarks: string;
  requestId: string;
}
export interface SubmitDecisionResult extends SoapExchange {
  referenceNumber: string;
  status: string;
}
export interface ClaimStatusResult extends SoapExchange {
  status: string;
  referenceNumber: string | null;
  payableAmount: number | null;
}

type Node = Record<string, unknown>;
interface Session {
  token: string;
  calls: number;
  renewAt: number;
}

const PLANS: readonly Plan[] = ["smart", "family", "senior"];

function toPlan(value: string): Plan {
  const words = value.toLowerCase().split(/[^a-z]+/);
  const plan = PLANS.find((p) => words.includes(p));
  if (!plan) throw new SoapProtocolError(`Unknown plan name: ${value}`);
  return plan;
}

function fields(input: SubmitDecisionInput, token: string): Fields {
  return {
    SessionToken: token,
    ClaimId: input.externalClaimId,
    Decision: input.decision.toUpperCase(),
    PayableAmount: String(input.payableAmount),
    Remarks: input.remarks,
    RequestId: input.requestId,
  };
}

/** The envelope as it will be stored, buildable before a session exists. */
export function previewSubmitXml(input: SubmitDecisionInput): string {
  return buildEnvelope("SubmitClaimDecision", fields(input, REDACTED));
}

export class SoapCoreClient {
  readonly #url: string;
  readonly #username: string;
  readonly #password: string;
  readonly #options: Required<Omit<SoapClientOptions, "baseUrl" | "username" | "password" | "onCall">>;
  readonly #onCall: SoapClientOptions["onCall"];
  #session: Session | undefined;
  #login: Promise<void> | undefined;

  constructor(options: SoapClientOptions = {}) {
    const {
      baseUrl = process.env.SOAP_BASE_URL,
      username = process.env.SOAP_USERNAME,
      password = process.env.SOAP_PASSWORD,
      onCall,
      ...rest
    } = options;
    if (!baseUrl || !username || !password) {
      throw new SoapConfigError("SOAP_BASE_URL, SOAP_USERNAME and SOAP_PASSWORD are required");
    }
    const base = baseUrl.replace(/\/+$/, "");
    this.#url = base.endsWith("/core") ? base : `${base}/core`;
    this.#username = username;
    this.#password = password;
    this.#onCall = onCall;
    this.#options = {
      timeoutMs: 15_000,
      maxAttempts: 5,
      backoffBaseMs: 500,
      backoffMaxMs: 8_000,
      maxCallsPerSession: 24,
      sessionTtlMs: 270_000,
      ...rest,
    };
  }

  async getPolicy(policyNumber: string): Promise<Policy> {
    const { response } = await this.#call("GetPolicy", (token) => ({ SessionToken: token, PolicyNumber: policyNumber }));
    const node = child(response, "Policy");
    const date = (name: string) => text(node, name).replace(/T.*$/, "");
    const parsed = policySchema.safeParse({
      policyNumber: text(node, "PolicyNumber"),
      plan: toPlan(text(node, "Plan")),
      memberName: text(node, "MemberName"),
      age: Number(text(node, "Age")),
      gender: text(node, "Gender"),
      dateOfBirth: date("DateOfBirth"),
      sumInsured: Number(text(node, "SumInsured")),
      firstPolicyStartDate: date("FirstPolicyStartDate"),
    });
    if (!parsed.success) throw new SoapProtocolError(`Invalid policy from core: ${parsed.error.message}`);
    return parsed.data;
  }

  /** Safe to repeat: the server returns the first result for a given requestId. */
  async submitClaimDecision(input: SubmitDecisionInput): Promise<SubmitDecisionResult> {
    if (!input.requestId || !input.externalClaimId) throw new InvalidRequestError("claim id and request id are required");
    if (!Number.isSafeInteger(input.payableAmount) || input.payableAmount < 0) {
      throw new InvalidRequestError(`payableAmount must be whole rupees, got ${input.payableAmount}`);
    }
    const { response, exchange } = await this.#call("SubmitClaimDecision", (token) => fields(input, token));
    return { referenceNumber: text(response, "ReferenceNumber"), status: text(response, "Status"), ...exchange };
  }

  async getClaimStatus(externalClaimId: string): Promise<ClaimStatusResult> {
    const { response, exchange } = await this.#call("GetClaimStatus", (token) => ({
      SessionToken: token,
      ClaimId: externalClaimId,
    }));
    const amount = optionalText(response, "PayableAmount");
    return {
      status: text(response, "Status"),
      referenceNumber: optionalText(response, "ReferenceNumber"),
      payableAmount: amount === null ? null : Number(amount),
      ...exchange,
    };
  }

  /** Runs one authenticated operation with session renewal, one expiry replay and backoff. */
  async #call(operation: Operation, build: (token: string) => Fields): Promise<{ response: Node; exchange: SoapExchange }> {
    const { maxAttempts, backoffBaseMs, backoffMaxMs } = this.#options;
    const started = performance.now();
    let attempts = 0;
    let failures = 0;
    let sessionRetried = false;
    const report = (outcome: string) =>
      this.#report({ operation, latencyMs: Math.round(performance.now() - started), attempts, outcome, sessionRetried });

    for (;;) {
      let token: string | undefined;
      try {
        token = await this.#acquire();
        attempts++;
        const result = await this.#send(operation, build(token));
        report("ok");
        return result;
      } catch (error) {
        if (!(error instanceof SoapError)) throw error;
        if (error instanceof SessionExpiredError) {
          // Only drop the session that failed, so late arrivals do not discard its replacement.
          if (this.#session?.token === token) this.#session = undefined;
          if (!sessionRetried) {
            sessionRetried = true;
            continue;
          }
        } else if (error.retryable && ++failures < maxAttempts) {
          const delay = Math.min(backoffMaxMs, backoffBaseMs * 2 ** (failures - 1));
          await new Promise((resolve) => setTimeout(resolve, delay / 2 + Math.random() * (delay / 2)));
          continue;
        }
        report(error.code);
        throw error;
      }
    }
  }

  /** Reserves one call on the shared session, logging in (once, for all waiters) if needed. */
  async #acquire(): Promise<string> {
    for (;;) {
      const session = this.#session;
      if (session && session.calls < this.#options.maxCallsPerSession && Date.now() < session.renewAt) {
        session.calls++;
        return session.token;
      }
      this.#login ??= this.#logIn().finally(() => {
        this.#login = undefined;
      });
      await this.#login;
    }
  }

  async #logIn(): Promise<void> {
    const started = performance.now();
    const renewAt = Date.now() + this.#options.sessionTtlMs;
    let outcome = "ok";
    try {
      const { response } = await this.#send("Login", { Username: this.#username, Password: this.#password });
      this.#session = { token: text(response, "SessionToken"), calls: 0, renewAt };
    } catch (error) {
      outcome = error instanceof SoapError ? error.code : "ERROR";
      throw error;
    } finally {
      this.#report({
        operation: "Login",
        latencyMs: Math.round(performance.now() - started),
        attempts: 1,
        outcome,
        sessionRetried: false,
      });
    }
  }

  async #send(operation: Operation, body: Fields): Promise<{ response: Node; exchange: SoapExchange }> {
    const envelope = buildEnvelope(operation, body);
    const secrets = [this.#password, body.SessionToken ?? ""];
    const requestXml = redact(envelope, secrets);
    let responseXml: string | undefined;
    try {
      let status: number;
      let raw: string;
      try {
        const reply = await request(this.#url, {
          method: "POST",
          headers: { "content-type": "text/xml; charset=utf-8", soapaction: `"${operation}"` },
          body: envelope,
          signal: AbortSignal.timeout(this.#options.timeoutMs),
        });
        status = reply.statusCode;
        raw = await reply.body.text();
      } catch (cause) {
        if (cause instanceof Error && cause.name === "TimeoutError") {
          throw new SoapTimeoutError(this.#options.timeoutMs, cause);
        }
        throw new SoapNetworkError(cause);
      }
      responseXml = redact(raw, secrets);
      let response: Node;
      try {
        // Faults arrive as HTTP 500, so the body is read before the status is judged.
        response = parseResponse(operation, raw);
      } catch (error) {
        if (status >= 300 && error instanceof SoapProtocolError) throw new SoapHttpError(status);
        throw error;
      }
      if (status >= 300) throw new SoapHttpError(status);
      return { response, exchange: { requestXml, responseXml } };
    } catch (error) {
      if (error instanceof SoapError) {
        error.requestXml = requestXml;
        error.responseXml = responseXml;
      }
      throw error;
    }
  }

  #report(call: SoapCall): void {
    const ignore = () => {};
    try {
      void Promise.resolve(this.#onCall?.(call)).catch(ignore);
    } catch {
      // An audit hook must never change the outcome of a core call.
    }
  }
}

