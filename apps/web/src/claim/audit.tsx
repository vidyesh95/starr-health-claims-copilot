import { useMutation } from "@tanstack/react-query";
import { Badge, Button, Notice, Spinner } from "../components/ui.tsx";
import { api, type ClaimDetail, queryClient } from "../lib/api.ts";
import { humanise, inr, when } from "../lib/format.ts";

export function useCoreAction(claimId: string, action: "push" | "reconcile") {
  return useMutation({
    mutationFn: () => api(`/claims/${claimId}/${action}`, {}),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["claim", claimId] }),
  });
}

const stateLabels: Record<string, string> = { reconciled: "Arrived, amounts match", submitted: "Sent", pending: "Not confirmed yet", failed: "Not sent" };

const eventLabels: Record<string, string> = {
  "claim.received": "Claim received",
  "claim.uploaded": "Papers added",
  "claim.queued": "Waiting to be read",
  "claim.extracted": "Papers read",
  "claim.adjudicated": "Amount worked out",
  "claim.duplicate_found": "Same bill found in another claim",
  "claim.ready": "Ready to review",
  "claim.failed": "Could not be read",
  "claim.network_changed": "Hospital network changed",
  "claim.push_requested": "Asked to send to Starr's system",
  "claim.reconcile_requested": "Asked to check with Starr's system",
  "policy.fetched": "Policy looked up",
  "policy.fetch_failed": "Policy could not be looked up",
  "llm.calls": "AI reading log",
  "soap.pushed": "Sent to Starr's system",
};
const actorLabels: Record<string, string> = { soap: "Starr's system", llm: "AI", system: "Automatic", rules: "Automatic" };

const value = (v: unknown): string =>
  v === null || v === undefined
    ? "none"
    : Array.isArray(v)
      ? v.map(value).join("; ") || "none"
      : typeof v === "object"
        ? Object.entries(v).map(([k, x]) => `${humanise(k).toLowerCase()} ${/amount|payable/i.test(k) && typeof x === "number" ? inr(x) : value(x)}`).join(", ")
        : String(v);

export function Audit({ detail }: { detail: ClaimDetail }) {
  const reconcile = useCoreAction(detail.claim.id, "reconcile");
  return (
    <div className="space-y-9 px-4 py-6 sm:px-6">
      <section aria-labelledby="core">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 id="core" className="text-lg font-semibold">Sent to Starr's system</h2>
          <Button
            className="ml-auto"
            busy={reconcile.isPending || detail.coreBusy === "reconcile"}
            disabled={detail.submissions.length === 0 || detail.coreBusy !== null}
            onClick={() => reconcile.mutate()}
          >
            Check it arrived
          </Button>
        </div>
        {detail.coreBusy && (
          <p role="status" className="flex items-center gap-2 text-muted">
            <Spinner /> {detail.coreBusy === "push" ? "Sending to Starr's system" : "Checking with Starr's system"}. This usually takes a few seconds and can take longer. You can keep working.
          </p>
        )}
        {(reconcile.error ?? detail.coreError) && <Notice tone="bad">{reconcile.error?.message ?? detail.coreError}</Notice>}
        {detail.submissions.length === 0 ? (
          <p className="text-muted">Nothing has been sent yet. Make a decision first, then send it.</p>
        ) : (
          <ul className="space-y-2">
            {detail.submissions.map((s) => (
              <li key={s.id} className="rounded-2xl border border-line p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={s.state === "reconciled" ? "ok" : s.state === "failed" ? "bad" : s.state === "submitted" ? "info" : "warn"}>{stateLabels[s.state] ?? humanise(s.state)}</Badge>
                  <span>{humanise(s.decision)} {inr(s.payableAmount)}</span>
                  <span className="text-muted">{s.referenceNumber ? `Ref ${s.referenceNumber}` : "No reference yet"}{s.coreStatus ? `, core status ${s.coreStatus}` : ""}</span>
                  <span className="ml-auto text-sm text-muted">{when(s.updatedAt)}, attempt {s.attempts}</span>
                </div>
                {s.error && <p className="text-bad">{s.error}</p>}
                {(s.requestXml || s.responseXml) && (
                  <details>
                    <summary className="w-fit rounded py-1 text-sm font-medium text-accent-strong">Technical details</summary>
                    {[["Request", s.requestXml], ["Response", s.responseXml]].map(([label, xml]) => (
                      <div key={label}>
                        <p className="mt-1 text-xs font-semibold">{label}</p>
                        <pre className="max-h-48 overflow-auto rounded bg-surface p-2 text-xs whitespace-pre-wrap" tabIndex={0}>{xml ?? "No response received"}</pre>
                      </div>
                    ))}
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="audit">
        <h2 id="audit" className="mb-1 text-lg font-semibold">Everything that happened</h2>
        {detail.audit.length === 0 ? (
          <p className="text-muted">No events recorded.</p>
        ) : (
          <ol>
            {[...detail.audit].reverse().map((event) => (
              <li key={event.id} className="border-b border-line py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={event.actor === "officer" ? "info" : "plain"}>{event.actorName ?? actorLabels[event.actor] ?? humanise(event.actor)}</Badge>
                  <span className="font-medium">{eventLabels[event.action] ?? humanise(event.action)}</span>
                  <span className="ml-auto text-sm text-muted">{when(event.createdAt)}{event.durationMs != null && `, took ${(event.durationMs / 1000).toFixed(1)} seconds`}</span>
                </div>
                {Object.values(event.detail).some((v) => v !== null) && (
                  <details open={event.actor === "officer"}>
                    <summary className="w-fit rounded py-1 text-sm font-medium text-accent-strong">Details</summary>
                    {Object.entries(event.detail).filter(([, v]) => v !== null).map(([k, v]) => (
                      <p key={k} className="text-sm break-words text-muted">{humanise(k)}: {value(v)}</p>
                    ))}
                  </details>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
