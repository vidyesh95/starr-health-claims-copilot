import type { Provenance } from "@starr/contracts";
import { Link } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { cn, Disc } from "../components/ui.tsx";
import { type ClaimDetail, pageImage, type RelatedClaim } from "../lib/api.ts";
import { humanise, inr } from "../lib/format.ts";
import type { OpenSource } from "./adjudication.tsx";

function Evidence({ source, label, pageId, children }: { source: Provenance; label: string; pageId?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1 overflow-hidden rounded-2xl border border-line">
      <div className="bg-surface px-4 py-2 text-sm font-semibold">{label}</div>
      <div className="space-y-2 px-4 py-3">
        <p><q>{source.verbatimQuote}</q></p>
        {source.translation && <p className="text-muted">English: {source.translation}</p>}
        {pageId && <img src={pageImage(pageId)} alt="" loading="lazy" className="h-32 w-full object-cover object-top" />}
        {children}
      </div>
    </div>
  );
}

const titles: Record<string, string> = {
  duplicate_bill: "This bill was used before",
  impossible_dates: "The dates don't make sense",
  total_mismatch: "The total doesn't add up",
  name_age_mismatch: "The name or age doesn't match",
};

const relatedFacts = (claim: RelatedClaim) => {
  const x = claim.extracted;
  return x && `${x.hospitalName.value ?? "-"}, bill ${x.billNumber.value ?? "-"}, ${inr(x.statedTotal.value)}, ${x.patientName.value ?? "-"}`;
};

export function Fraud({ detail, active, onOpen }: { detail: ClaimDetail; active?: string; onOpen: OpenSource }) {
  const { adjudication } = detail;
  if (!adjudication) return <p className="p-6 text-muted">Checks run once the papers have been read.</p>;
  if (adjudication.fraudSignals.length === 0) {
    return (
      <div className="flex items-center gap-4 px-4 py-6 sm:px-6">
        <Disc tone="ok"><ShieldCheck aria-hidden /></Disc>
        <div>
          <h2 className="text-lg font-semibold">No warnings</h2>
          <p className="text-muted">We checked for repeated bills, wrong dates, totals that don't add up, and names or ages that don't match.</p>
        </div>
      </div>
    );
  }
  const own = detail.files.map((f) => f.id);

  return (
    <ul className="space-y-8 px-4 py-6 sm:px-6">
      {adjudication.fraudSignals.map((signal, s) => {
        const related = detail.related.find((r) => r.id === signal.relatedClaimId || r.externalId === signal.relatedClaimId);
        // The other claim's bill page, shown beside ours when the signal points at another claim.
        const theirs = related?.extracted?.statedTotal.source ?? related?.extracted?.billNumber.source ?? null;
        const pageIn = (pages: ClaimDetail["pages"], e: Provenance) => pages.find((p) => p.fileId === e.fileId && p.pageNumber === e.pageNumber);
        return (
          <li key={s} className="space-y-4 border-b border-line pb-8 last:border-0">
            <div className="flex items-start gap-4">
              <Disc tone="bad"><ShieldAlert aria-hidden /></Disc>
              <div>
                <h2 className="text-lg font-semibold">{titles[signal.flag] ?? humanise(signal.flag)}</h2>
                <p>{signal.message}</p>
              </div>
            </div>
            {related && (
              <p>
                The other claim:{" "}
                <Link to="/claims/$claimId" params={{ claimId: related.id }} className="rounded font-medium text-accent-strong underline underline-offset-4">{related.externalId}</Link>
                <span className="text-muted"> {relatedFacts(related)}</span>
              </p>
            )}
            {!related && signal.relatedClaimId && <p className="text-muted">Related claim {signal.relatedClaimId} is no longer available.</p>}
            <div className="flex flex-col gap-3 @md:flex-row">
              {signal.evidence.map((source, e) => {
                const key = `fraud:${s}:${e}`;
                const mine = own.includes(source.fileId);
                const page = pageIn(mine ? detail.pages : (related?.pages ?? []), source);
                const index = page && mine ? detail.pages.indexOf(page) + 1 : null;
                return (
                  <Evidence key={key} source={source} pageId={page?.id} label={mine ? `This claim${index ? `, page ${index}` : ""}` : `Claim ${related?.externalId ?? "other"}`}>
                    {mine ? (
                      <button type="button" aria-pressed={active === key} onClick={() => onOpen(key, source)} className={cn("min-h-11 rounded font-medium text-accent-strong underline underline-offset-4", active === key && "font-semibold")}>
                        Show on page
                      </button>
                    ) : related && (
                      <Link to="/claims/$claimId" params={{ claimId: related.id }} search={{ file: source.fileId, page: source.pageNumber, papers: true }} className="rounded font-medium text-accent-strong underline underline-offset-4">
                        Open that page
                      </Link>
                    )}
                  </Evidence>
                );
              })}
              {related && theirs && signal.evidence.every((e) => own.includes(e.fileId)) && (
                <Evidence source={theirs} pageId={pageIn(related.pages, theirs)?.id} label={`Claim ${related.externalId}`}>
                  <Link to="/claims/$claimId" params={{ claimId: related.id }} search={{ file: theirs.fileId, page: theirs.pageNumber, papers: true }} className="rounded font-medium text-accent-strong underline underline-offset-4">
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
