import { lookup as dnsLookup } from "node:dns/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isBlockedAddress } from "./address.ts";

export class DownloadError extends Error {
  readonly retryable: boolean;
  constructor(message: string, retryable = false, options?: ErrorOptions) {
    super(message, options);
    this.name = "DownloadError";
    this.retryable = retryable;
  }
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export interface DownloadOptions {
  maxBytes?: number;
  /** Deadline for one attempt, redirects included. */
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  maxRedirects?: number;
  /** Local evals only. Defaults to ALLOW_PRIVATE_DOWNLOADS=true. */
  allowPrivate?: boolean;
  /** Overridable for tests, as is `resolve`. */
  isBlocked?: (address: string) => boolean;
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
}

export interface Download {
  data: Buffer;
  contentType: string | null;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
type Settings = Required<DownloadOptions>;

/** Origin and path only: query strings of signed URLs must not reach logs. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return "<invalid url>";
  }
}

export async function downloadFile(url: string, options: DownloadOptions = {}): Promise<Download> {
  const settings: Settings = {
    maxBytes: 25 * 1024 * 1024,
    timeoutMs: 30_000,
    retries: 2,
    retryDelayMs: 500,
    maxRedirects: 3,
    allowPrivate: process.env.ALLOW_PRIVATE_DOWNLOADS === "true",
    isBlocked: isBlockedAddress,
    resolve: (hostname) => dnsLookup(hostname, { all: true, verbatim: true }),
    ...options,
  };
  for (let attempt = 0; ; attempt++) {
    try {
      return await attemptDownload(url, settings);
    } catch (cause) {
      const error = cause instanceof DownloadError
        ? cause
        : new DownloadError(`Network error: ${cause instanceof Error ? cause.message : String(cause)}`, true, { cause });
      if (!error.retryable || attempt >= settings.retries) throw error;
      await new Promise((done) => setTimeout(done, settings.retryDelayMs * 2 ** attempt));
    }
  }
}

async function attemptDownload(start: string, settings: Settings): Promise<Download> {
  const signal = AbortSignal.timeout(settings.timeoutMs);
  let url = parseUrl(start);
  for (let redirects = 0; ; redirects++) {
    const addresses = await abortable(validatedAddresses(url, settings), signal);
    const response = await request(url, addresses, signal);
    const status = response.statusCode ?? 0;

    if (REDIRECTS.has(status)) {
      response.destroy();
      if (redirects >= settings.maxRedirects) throw new DownloadError("Too many redirects");
      const location = response.headers.location;
      if (!location) throw new DownloadError(`Redirect ${status} without Location`);
      url = parseUrl(location, url);
      continue;
    }
    if (status !== 200) {
      response.destroy();
      throw new DownloadError(`HTTP ${status} from ${redactUrl(url.href)}`, status >= 500 || status === 429);
    }
    return { data: await readBody(response, settings.maxBytes), contentType: response.headers["content-type"] ?? null };
  }
}

function parseUrl(value: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new DownloadError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new DownloadError(`Unsupported protocol ${url.protocol}`);
  if (url.username || url.password) throw new DownloadError("Credentials in URL are not allowed");
  return url;
}

async function validatedAddresses(url: URL, { resolve, allowPrivate, isBlocked }: Settings): Promise<ResolvedAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] : await resolve(host);
  if (addresses.length === 0) throw new DownloadError(`No address for ${host}`, true);
  // One bad record rejects the host: a mixed answer is a rebinding signature.
  if (!allowPrivate && addresses.some((a) => isBlocked(a.address))) {
    throw new DownloadError(`Blocked address for ${host}`);
  }
  return addresses;
}

/** Connects only to the addresses already validated; DNS is never asked again. */
function request(url: URL, addresses: ResolvedAddress[], signal: AbortSignal): Promise<IncomingMessage> {
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  };
  const client = url.protocol === "https:" ? https : http;
  return new Promise((done, fail) => {
    client
      // agent: false so a pooled socket to an unvalidated address is never reused.
      .get(url, { agent: false, lookup, signal, headers: { "accept-encoding": "identity" } }, done)
      .on("error", fail);
  });
}

async function readBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new DownloadError(`File exceeds ${maxBytes} bytes`);
  try {
    const encoding = response.headers["content-encoding"];
    if (encoding && encoding !== "identity") throw new DownloadError(`Unsupported content encoding ${encoding}`);
    if (Number(response.headers["content-length"]) > maxBytes) throw tooLarge();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) throw tooLarge();
      chunks.push(chunk);
    }
    if (!response.complete) throw new DownloadError("Response was truncated", true);
    return Buffer.concat(chunks);
  } finally {
    response.destroy();
  }
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const onAbort = () => fail(signal.reason);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(done, fail).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
