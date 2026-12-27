import { createHash } from "node:crypto";
import type { Decision } from "@starr/contracts";
import type { Db, soapSubmissions } from "@starr/db";
import { previewSubmitXml, type SoapCoreClient } from "./client.ts";
import { SoapError } from "./errors.ts";

export type SubmissionState = (typeof soapSubmissions.$inferSelect)["state"];

export interface PushDecisionInput {
  /** claims.id */
  claimId: string;
  /** The claim id the core system knows. */
  externalClaimId: string;
  decision: Decision;
  payableAmount: number;
  remarks: string;
}
export interface PushResult {
  submissionId: string;
  requestId: string;
  referenceNumber: string;
  coreStatus: string;
  state: "submitted" | "reconciled";
  /** True when an earlier push had already recorded this decision. */
  reused: boolean;
}
export interface ReconcileResult {
  submissionId: string;
  matched: boolean;
  differences: string[];
  state: SubmissionState;
}

/** The slice of pg's PoolClient used here; soap-core does not depend on pg directly. */
interface Connection {
  query<R extends object = object>(text: string, values?: unknown[]): Promise<{ rows: R[] }>;
  on(event: "error", listener: (error: Error) => void): unknown;
  off(event: "error", listener: (error: Error) => void): unknown;
  release(destroy?: boolean): void;
}

/**
 * Stable for one claim, decision and amount. Remarks are deliberately left out. `revision` counts
 * earlier uses of the same decision, so going back to it (A, B, A) is a new request to the core.
 */
export function requestIdFor(claimId: string, decision: Decision, payableAmount: number, revision = 0): string {
  const parts: unknown[] = [claimId.toLowerCase(), decision, payableAmount];
  if (revision > 0) parts.push(revision);
  const key = JSON.stringify(parts);
  return `sc-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

/** Serialises work on one claim across processes with a session-level advisory lock. */
async function withClaimLock<T>(db: Db, claimId: string, work: (connection: Connection) => Promise<T>): Promise<T> {
  const connection: Connection = await db.$client.connect();
  const ignore = () => {};
  connection.on("error", ignore);
  const key = `soap:${claimId.toLowerCase()}`;
  let broken = false;
  try {
    await connection.query("select pg_advisory_lock(hashtextextended($1, 0))", [key]);
    try {
      return await work(connection);
    } finally {
      await connection.query("select pg_advisory_unlock(hashtextextended($1, 0))", [key]).catch(() => {
        broken = true;
      });
    }
  } finally {
    connection.off("error", ignore);
    // Destroying a connection also releases any lock it still holds.
    connection.release(broken);
  }
}

async function audit(connection: Connection, claimId: string, action: string, detail: Record<string, unknown>, started: number) {
  await connection.query(
    "insert into audit_events (claim_id, actor, action, detail, duration_ms) values ($1, 'soap', $2, $3, $4)",
    [claimId, action, JSON.stringify(detail), Math.round(performance.now() - started)],
  );
}

interface Row {
  id: string;
  state: SubmissionState;
  referenceNumber: string | null;
  coreStatus: string | null;
}

/**
 * Records a decision in the core system exactly once. The row and its RequestId are committed
 * before the call, so calling again after a crash or timeout replays the same request.
 */
export async function pushDecision(db: Db, client: SoapCoreClient, input: PushDecisionInput): Promise<PushResult> {
  const { claimId, externalClaimId, decision, payableAmount, remarks } = input;
  return withClaimLock(db, claimId, async (connection) => {
    const started = performance.now();
    const history = await connection.query<{ requestId: string; decision: Decision; payableAmount: number }>(
      `select request_id as "requestId", decision, payable_amount as "payableAmount"
       from soap_submissions where claim_id = $1 order by created_at desc`,
      [claimId],
    );
    const same = history.rows.filter((r) => r.decision === decision && r.payableAmount === payableAmount);
    // Repeating the latest decision replays it; returning to an older one starts a new revision.
    const requestId =
      same[0] && same[0] === history.rows[0]
        ? same[0].requestId
        : requestIdFor(claimId, decision, payableAmount, same.length);
    const call = { externalClaimId, decision, payableAmount, remarks, requestId };
    await connection.query(
      `insert into soap_submissions (claim_id, request_id, decision, payable_amount)
       values ($1, $2, $3, $4) on conflict (request_id) do nothing`,
      [claimId, requestId, decision, payableAmount],
    );
    const { rows } = await connection.query<Row>(
      `select id, state, reference_number as "referenceNumber", core_status as "coreStatus"
       from soap_submissions where request_id = $1`,
      [requestId],
    );
    const row = rows[0]!;
    if (row.referenceNumber) {
      return {
        submissionId: row.id,
        requestId,
        referenceNumber: row.referenceNumber,
        coreStatus: row.coreStatus ?? "",
        state: row.state === "reconciled" ? "reconciled" : "submitted",
        reused: true,
      };
    }

    await connection.query(
      `update soap_submissions set state = 'pending', attempts = attempts + 1, error = null,
       request_xml = $2, response_xml = null, updated_at = now() where id = $1`,
      [row.id, previewSubmitXml(call)],
    );
    let result;
    try {
      result = await client.submitClaimDecision(call);
    } catch (error) {
      const soap = error instanceof SoapError ? error : undefined;
      const message = error instanceof Error ? error.message : String(error);
      // A retryable failure may have reached the core: it stays pending until replayed.
      const state = soap && !soap.retryable ? "failed" : "pending";
      await connection.query(
        `update soap_submissions set state = $2, error = $3, request_xml = coalesce($4, request_xml),
         response_xml = $5, updated_at = now() where id = $1`,
        [row.id, state, message, soap?.requestXml ?? null, soap?.responseXml ?? null],
      );
      await audit(connection, claimId, "soap.push_failed", { requestId, code: soap?.code ?? "ERROR", message }, started);
      throw error;
    }
    await connection.query(
      `update soap_submissions set state = 'submitted', reference_number = $2, core_status = $3,
       request_xml = $4, response_xml = $5, updated_at = now() where id = $1`,
      [row.id, result.referenceNumber, result.status, result.requestXml, result.responseXml],
    );
    await audit(
      connection,
      claimId,
      "soap.pushed",
      { requestId, decision, payableAmount, referenceNumber: result.referenceNumber },
      started,
    );
    return {
      submissionId: row.id,
      requestId,
      referenceNumber: result.referenceNumber,
      coreStatus: result.status,
      state: "submitted",
      reused: false,
    };
  });
}

/** Compares a submission with what the core holds now. The core reports only the claim's latest decision. */
export async function reconcile(db: Db, client: SoapCoreClient, submissionId: string): Promise<ReconcileResult> {
  const found = await db.$client.query<{ claimId: string }>(
    `select claim_id as "claimId" from soap_submissions where id = $1`,
    [submissionId],
  );
  const claimId = found.rows[0]?.claimId;
  if (!claimId) throw new Error(`Unknown SOAP submission: ${submissionId}`);

  return withClaimLock(db, claimId, async (connection) => {
    const started = performance.now();
    const { rows } = await connection.query<{
      state: SubmissionState;
      referenceNumber: string | null;
      payableAmount: number;
      externalClaimId: string;
    }>(
      `select s.state, s.reference_number as "referenceNumber", s.payable_amount as "payableAmount",
       c.external_id as "externalClaimId"
       from soap_submissions s join claims c on c.id = s.claim_id where s.id = $1`,
      [submissionId],
    );
    const row = rows[0];
    if (!row) throw new Error(`Unknown SOAP submission: ${submissionId}`);
    if (!row.referenceNumber) {
      return { submissionId, matched: false, differences: ["not submitted: push the decision again"], state: row.state };
    }

    const core = await client.getClaimStatus(row.externalClaimId);
    const differences: string[] = [];
    const compare = (name: string, ours: unknown, theirs: unknown) => {
      if (ours !== theirs) differences.push(`${name}: ours ${ours}, core ${theirs ?? "none"}`);
    };
    compare("status", "DECIDED", core.status);
    compare("referenceNumber", row.referenceNumber, core.referenceNumber);
    compare("payableAmount", row.payableAmount, core.payableAmount);

    const matched = differences.length === 0;
    const state: SubmissionState = matched ? "reconciled" : "submitted";
    await connection.query(
      "update soap_submissions set state = $2, core_status = $3, error = $4, updated_at = now() where id = $1",
      [submissionId, state, core.status, matched ? null : `reconcile mismatch: ${differences.join("; ")}`],
    );
    await audit(connection, claimId, matched ? "soap.reconciled" : "soap.mismatch", { submissionId, differences }, started);
    return { submissionId, matched, differences, state };
  });
}
