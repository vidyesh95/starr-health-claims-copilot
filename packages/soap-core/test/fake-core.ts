import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Action = "busy" | "expired" | "hang" | "drop" | "http500" | "invalid";

/** In-memory stand-in for the sandbox, using envelopes copied from the real one. */
export async function fakeCore(options: { maxCalls?: number; delayMs?: number } = {}) {
  const { maxCalls = 25, delayMs = 5 } = options;
  const sessions = new Map<string, number>();
  const byRequestId = new Map<string, string>();
  const latest = new Map<string, { reference: string; amount: string }>();
  const log: { operation: string; xml: string }[] = [];
  /** Actions consumed in order by the next non-Login requests. */
  const script: Action[] = [];
  let tokens = 0;

  const envelope = (body: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:core="http://starrhealth.example/core/v1"><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;
  const fault = (code: string) =>
    envelope(
      `<soapenv:Fault><faultcode>soapenv:Client</faultcode><faultstring>${code}</faultstring><detail><core:ErrorCode>${code}</core:ErrorCode></detail></soapenv:Fault>`,
    );
  const element = (name: string, value: string) => `<core:${name}>${value}</core:${name}>`;

  function answer(operation: string, xml: string): [number, string] {
    const get = (name: string) => new RegExp(`<core:${name}>([^<]*)</core:${name}>`).exec(xml)?.[1] ?? "";
    const ok = (body: string): [number, string] => [200, envelope(element(`${operation}Response`, body))];
    if (operation === "Login") {
      const token = `token-secret-${++tokens}`;
      sessions.set(token, 0);
      return ok(element("SessionToken", token) + element("ExpiresInSeconds", "300"));
    }
    const token = get("SessionToken");
    const used = sessions.get(token);
    if (used === undefined || used >= maxCalls) return [500, fault("SESSION_EXPIRED")];
    sessions.set(token, used + 1);
    if (operation === "GetPolicy") {
      if (get("PolicyNumber") === "NOPE") return [500, fault("POLICY_NOT_FOUND")];
      const values = {
        PolicyNumber: get("PolicyNumber"),
        Plan: "SENIOR",
        MemberName: "Test &amp; Member",
        Age: "52",
        Gender: "F",
        DateOfBirth: "1974-03-09",
        SumInsured: "500000",
        FirstPolicyStartDate: "2024-01-20",
      };
      return ok(element("Policy", Object.entries(values).map(([k, v]) => element(k, v)).join("")));
    }
    if (operation === "SubmitClaimDecision") {
      const requestId = get("RequestId");
      let reference = byRequestId.get(requestId);
      if (!reference) {
        reference = `REF${byRequestId.size + 1}`;
        byRequestId.set(requestId, reference);
        latest.set(get("ClaimId"), { reference, amount: get("PayableAmount") });
      }
      return ok(element("ReferenceNumber", reference) + element("Status", "RECORDED"));
    }
    const claim = latest.get(get("ClaimId"));
    return ok(
      element("Status", claim ? "DECIDED" : "PENDING") +
        element("ReferenceNumber", claim?.reference ?? "") +
        element("PayableAmount", claim?.amount ?? ""),
    );
  }

  const server = createServer((req, res) => {
    let xml = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (xml += chunk));
    req.on("end", () => {
      const operation = String(req.headers.soapaction).replaceAll('"', "");
      log.push({ operation, xml });
      const action = operation === "Login" ? undefined : script.shift();
      setTimeout(() => {
        if (action === "drop") return req.socket.destroy();
        // "hang" still processes the request, like a reply lost after the core recorded it.
        if (action === "hang") return void answer(operation, xml);
        const [status, body] =
          action === "busy"
            ? [500, fault("SYSTEM_BUSY")]
            : action === "expired"
              ? [500, fault("SESSION_EXPIRED")]
              : action === "invalid"
                ? [500, fault("INVALID_REQUEST")]
                : action === "http500"
                  ? [502, "<html>bad gateway</html>"]
                  : answer(operation, xml);
        res.writeHead(status, { "content-type": "text/xml" }).end(body);
      }, delayMs);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    script,
    log,
    references: byRequestId,
    count: (operation: string) => log.filter((entry) => entry.operation === operation).length,
    expireAll: () => sessions.clear(),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
export type FakeCore = Awaited<ReturnType<typeof fakeCore>>;
