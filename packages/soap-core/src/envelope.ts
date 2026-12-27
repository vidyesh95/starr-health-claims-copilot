import { XMLParser } from "fast-xml-parser";
import { faultError, SoapProtocolError } from "./errors.ts";

export const NAMESPACE = "http://starrhealth.example/core/v1";
export const REDACTED = "[REDACTED]";

export type Operation = "Login" | "GetPolicy" | "SubmitClaimDecision" | "GetClaimStatus";
export type Fields = Record<string, string>;

/** Characters that XML 1.0 cannot carry at all, even escaped. */
const ILLEGAL = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;
const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
  "\r": "&#13;",
};

export function escapeXml(value: string): string {
  return value.replace(ILLEGAL, "").replace(/[&<>"'\r]/g, (c) => ENTITIES[c]!);
}

export function buildEnvelope(operation: Operation, fields: Fields): string {
  const body = Object.entries(fields)
    .map(([name, value]) => `<core:${name}>${escapeXml(value)}</core:${name}>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="${NAMESPACE}">` +
    `<soapenv:Body><core:${operation}>${body}</core:${operation}></soapenv:Body></soapenv:Envelope>`
  );
}

/** Blanks token and password elements, then any echo of the secret values themselves. */
export function redact(xml: string, secrets: readonly string[] = []): string {
  let out = xml.replace(
    /(<(?:[\w-]+:)?(SessionToken|Password)(?:\s[^>]*)?>)[\s\S]*?(<\/(?:[\w-]+:)?\2\s*>)/g,
    `$1${REDACTED}$3`,
  );
  for (const secret of secrets) {
    // Very short values would blank unrelated text.
    if (secret.length >= 6) out = out.replaceAll(secret, REDACTED).replaceAll(escapeXml(secret), REDACTED);
  }
  return out;
}

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: true });

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && !Array.isArray(v);

/** Returns the `<OperationResponse>` element, or throws the typed fault. */
export function parseResponse(operation: Operation, xml: string): Node {
  let document: unknown;
  try {
    document = parser.parse(xml, true);
  } catch (cause) {
    throw new SoapProtocolError(`Unparseable ${operation} response`, cause);
  }
  const envelope = isNode(document) ? document.Envelope : undefined;
  const body = isNode(envelope) ? envelope.Body : undefined;
  if (!isNode(body)) throw new SoapProtocolError(`${operation} response has no SOAP body`);
  if (isNode(body.Fault)) {
    const { Fault } = body;
    const code = isNode(Fault.detail) ? Fault.detail.ErrorCode : undefined;
    throw faultError(String(code ?? Fault.faultcode ?? "UNKNOWN"), String(Fault.faultstring ?? "SOAP fault"));
  }
  const response = body[`${operation}Response`];
  if (!isNode(response)) throw new SoapProtocolError(`Missing ${operation}Response`);
  return response;
}

export function text(node: Node, name: string): string {
  const value = node[name];
  if (typeof value !== "string" || value === "") throw new SoapProtocolError(`Response is missing ${name}`);
  return value;
}

export function child(node: Node, name: string): Node {
  const value = node[name];
  if (!isNode(value)) throw new SoapProtocolError(`Response is missing ${name}`);
  return value;
}

export function optionalText(node: Node, name: string): string | null {
  const value = node[name];
  return typeof value === "string" && value !== "" ? value : null;
}
