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
    <div className="space-y-5 p-4">
      <section aria-labelledby="core">
        <div className="mb-2 flex items-center gap-2">
          <h2 id="core" className="font-semibold">Core system</h2>
          <Button
            className="ml-auto"
            busy={reconcile.isPending || detail.coreBusy === "reconcile"}
            disabled={detail.submissions.length === 0 || detail.coreBusy !== null}
            onClick={() => reconcile.mutate()}
          >
            Reconcile with core
          </Button>
        </div>
        {detail.coreBusy && (
          <p role="status" className="flex items-center gap-2 text-muted">
            <Spinner /> {detail.coreBusy === "push" ? "Pushing to the core system" : "Checking the core system"}. This usually takes a few seconds and can take longer. You can keep working.
          </p>
        )}
        {(reconcile.error ?? detail.coreError) && <Notice tone="bad">{reconcile.error?.message ?? detail.coreError}</Notice>}
        {detail.submissions.length === 0 ? (
          <p className="text-muted">Nothing has been pushed yet.</p>
        ) : (
          <ul className="space-y-2">
            {detail.submissions.map((s) => (
              <li key={s.id} className="rounded border border-line p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={s.state === "reconciled" ? "ok" : s.state === "failed" ? "bad" : "warn"}>{humanise(s.state)}</Badge>
                  <span>{humanise(s.decision)} {inr(s.payableAmount)}</span>
                  <span className="text-muted">{s.referenceNumber ? `Ref ${s.referenceNumber}` : "No reference yet"}{s.coreStatus ? `, core status ${s.coreStatus}` : ""}</span>
                  <span className="ml-auto text-xs text-muted">{when(s.updatedAt)}, attempt {s.attempts}</span>
                </div>
                {s.error && <p className="text-bad">{s.error}</p>}
                {(s.requestXml || s.responseXml) && (
                  <details>
                    <summary className="text-accent">XML exchange (session token redacted)</summary>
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
        <h2 id="audit" className="mb-2 font-semibold">Audit trail</h2>
        {detail.audit.length === 0 ? (
          <p className="text-muted">No events recorded.</p>
        ) : (
          <ol className="border-t border-line">
            {[...detail.audit].reverse().map((event) => (
              <li key={event.id} className="border-b border-line py-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={event.actor === "officer" ? "info" : "plain"}>{event.actorName ?? humanise(event.actor)}</Badge>
                  <span className="font-medium">{humanise(event.action)}</span>
                  <span className="ml-auto text-xs text-muted">{when(event.createdAt)}{event.durationMs != null && `, ${event.durationMs} ms`}</span>
                </div>
                {Object.entries(event.detail).filter(([, v]) => v !== null).map(([k, v]) => (
                  <p key={k} className="text-xs break-words text-muted">{humanise(k)}: {value(v)}</p>
                ))}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
