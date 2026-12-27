import type { Provenance } from "@starr/contracts";
import { Link } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge, cn } from "../components/ui.tsx";
import { type ClaimDetail, pageImage, type RelatedClaim } from "../lib/api.ts";
import { humanise, inr } from "../lib/format.ts";
import type { OpenSource } from "./adjudication.tsx";

function Evidence({ source, label, pageId, children }: { source: Provenance; label: string; pageId?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1 rounded border border-line">
      <div className="border-b border-line bg-surface px-2 py-1 text-xs font-semibold">{label}</div>
      <div className="space-y-1 p-2">
        <p><q>{source.verbatimQuote}</q></p>
        {source.translation && <p className="text-muted">English: {source.translation}</p>}
        {pageId && <img src={pageImage(pageId)} alt="" loading="lazy" className="h-32 w-full object-cover object-top" />}
        {children}
      </div>
    </div>
  );
}

const relatedFacts = (claim: RelatedClaim) => {
  const x = claim.extracted;
  return x && `${x.hospitalName.value ?? "-"}, bill ${x.billNumber.value ?? "-"}, ${inr(x.statedTotal.value)}, ${x.patientName.value ?? "-"}`;
};

export function Fraud({ detail, active, onOpen }: { detail: ClaimDetail; active?: string; onOpen: OpenSource }) {
  const { adjudication } = detail;
  if (!adjudication) return <p className="p-4 text-muted">Fraud checks have not run yet.</p>;
  if (adjudication.fraudSignals.length === 0) {
    return (
      <p className="flex items-center gap-2 p-4 text-ok">
        <ShieldCheck aria-hidden className="size-4" /> No fraud or quality signals were raised.
      </p>
    );
  }
  const own = detail.files.map((f) => f.id);

  return (
    <ul className="space-y-4 p-4">
      {adjudication.fraudSignals.map((signal, s) => {
        const related = detail.related.find((r) => r.id === signal.relatedClaimId || r.externalId === signal.relatedClaimId);
        // The other claim's bill page, shown beside ours when the signal points at another claim.
        const theirs = related?.extracted?.statedTotal.source ?? related?.extracted?.billNumber.source ?? null;
        const pageIn = (pages: ClaimDetail["pages"], e: Provenance) => pages.find((p) => p.fileId === e.fileId && p.pageNumber === e.pageNumber);
        return (
          <li key={s} className="space-y-2 border-b border-line pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="bad" icon={<ShieldAlert aria-hidden className="size-3" />}>{humanise(signal.flag)}</Badge>
              <span>{signal.message}</span>
            </div>
            {related && (
              <p>
                Related claim:{" "}
                <Link to="/claims/$claimId" params={{ claimId: related.id }} className="text-accent underline">{related.externalId}</Link>
                <span className="text-muted"> {relatedFacts(related)}</span>
              </p>
            )}
            {!related && signal.relatedClaimId && <p className="text-muted">Related claim {signal.relatedClaimId} is no longer available.</p>}
            <div className="flex flex-col gap-2 sm:flex-row">
              {signal.evidence.map((source, e) => {
                const key = `fraud:${s}:${e}`;
                const mine = own.includes(source.fileId);
                const page = pageIn(mine ? detail.pages : (related?.pages ?? []), source);
                const index = page && mine ? detail.pages.indexOf(page) + 1 : null;
                return (
                  <Evidence key={key} source={source} pageId={page?.id} label={mine ? `This claim${index ? `, page ${index}` : ""}` : `Claim ${related?.externalId ?? "other"}`}>
                    {mine ? (
                      <button type="button" aria-pressed={active === key} onClick={() => onOpen(key, source)} className={cn("text-accent underline", active === key && "font-semibold")}>
                        Show on page
                      </button>
                    ) : related && (
                      <Link to="/claims/$claimId" params={{ claimId: related.id }} search={{ file: source.fileId, page: source.pageNumber }} className="text-accent underline">
                        Open that page
                      </Link>
                    )}
                  </Evidence>
                );
              })}
              {related && theirs && signal.evidence.every((e) => own.includes(e.fileId)) && (
                <Evidence source={theirs} pageId={pageIn(related.pages, theirs)?.id} label={`Claim ${related.externalId}`}>
                  <Link to="/claims/$claimId" params={{ claimId: related.id }} search={{ file: theirs.fileId, page: theirs.pageNumber }} className="text-accent underline">
                    Open that page
                  </Link>
                </Evidence>
              )}
              {signal.evidence.length === 0 && <p className="text-muted">No page evidence was recorded.</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
