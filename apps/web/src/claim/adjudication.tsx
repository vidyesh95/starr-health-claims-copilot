import type { Provenance } from "@starr/contracts";
import { useMutation } from "@tanstack/react-query";
import { FileSearch } from "lucide-react";
import { useState } from "react";
import { Badge, DecisionBadge, Dialog, Notice, Spinner, cn } from "../components/ui.tsx";
import { api, type ClaimDetail, queryClient } from "../lib/api.ts";
import { claimTypeLabel, humanise, inr, inrExact, versionLabel } from "../lib/format.ts";

export type OpenSource = (key: string, source: Provenance) => void;

const FIELDS = [
  "patientName", "patientAge", "policyNumber", "hospitalName", "billNumber", "admissionDate",
  "dischargeDate", "diagnosis", "procedureName", "dayCareMentioned", "statedTotal",
] as const;

export function Adjudication({ detail, active, onOpen }: { detail: ClaimDetail; active?: string; onOpen: OpenSource }) {
  const { extracted, adjudication, claim } = detail;
  const [clause, setClause] = useState<string>();
  const network = useMutation({
    mutationFn: (value: string) => api<ClaimDetail>(`/claims/${claim.id}/network`, { network: value }),
    onSuccess: (data) => {
      queryClient.setQueryData(["claim", claim.id], data);
      void queryClient.invalidateQueries({ queryKey: ["claims"] });
    },
  });
  if (!extracted || !adjudication) return <p className="p-4 text-muted">Extraction and adjudication are not available yet.</p>;

  const lines = new Map(adjudication.lines.map((line) => [line.lineItemId, line]));
  const clauseButton = (id: string) => (
    <button type="button" onClick={() => setClause(id)} className="text-accent underline underline-offset-2">
      Clause {id}
    </button>
  );
  const citation = detail.citations.find((c) => c.clause === clause);

  return (
    <div className="space-y-5 p-4">
      <section aria-labelledby="result">
        <h2 id="result" className="mb-2 font-semibold">System recommendation</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <DecisionBadge decision={adjudication.decision} />
          <span className="text-lg font-semibold">{inr(adjudication.payableAmount)}</span>
          <span className="text-muted">of {inr(adjudication.totalBilled)} billed</span>
          <Badge>{claimTypeLabel(adjudication.claimType)}</Badge>
          <Badge>Rules {versionLabel(adjudication.ruleVersion)}</Badge>
          <label className="flex items-center gap-1.5">
            Hospital network
            <select
              className="h-7 rounded-md border border-line px-1"
              value={claim.network === null ? "unknown" : claim.network ? "yes" : "no"}
              disabled={claim.status !== "ready" || network.isPending || detail.coreBusy !== null}
              onChange={(e) => network.mutate(e.target.value)}
            >
              <option value="unknown">Unknown</option>
              <option value="yes">Network</option>
              <option value="no">Non-network</option>
            </select>
            {network.isPending && <Spinner />}
          </label>
        </div>
        {claim.officerDecision && <p className="mt-1 text-xs text-muted">Changing the network status recalculates the claim and clears the officer decision.</p>}
        {network.isError && <Notice tone="bad">{network.error.message}</Notice>}
        <ul className="mt-2 list-disc pl-5">
          {adjudication.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </section>

      <section aria-labelledby="fields">
        <h2 id="fields" className="mb-2 font-semibold">Extracted fields</h2>
        <div className="grid grid-cols-1 border-t border-line sm:grid-cols-2">
          {FIELDS.map((name) => {
            const { value, source, confidence } = extracted[name];
            const key = `field:${name}`;
            const text =
              value === null ? "Not found" : name === "statedTotal" ? inrExact(value as number) : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
            const body = (
              <>
                <span className="block text-xs text-muted">{humanise(name)}</span>
                <span className={cn("flex items-center gap-1.5", value === null && "text-muted")}>
                  <span className="min-w-0 break-words">{text}</span>
                  {value !== null && confidence < 0.7 && <Badge tone="warn">Check: low confidence</Badge>}
                  {source && <FileSearch aria-hidden className="ml-auto size-3.5 shrink-0 text-accent" />}
                </span>
              </>
            );
            return source ? (
              <button
                key={name}
                type="button"
                aria-pressed={active === key}
                onClick={() => onOpen(key, source)}
                className={cn("border-b border-line px-2 py-1 text-left hover:bg-accent-soft", active === key && "bg-accent-soft")}
              >
                {body}
              </button>
            ) : (
              <div key={name} className="border-b border-line px-2 py-1">{body}<span className="sr-only">No source page</span></div>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="waterfall">
        <h2 id="waterfall" className="mb-2 font-semibold">Billed to payable</h2>
        {adjudication.waterfall.length === 0 ? (
          <p className="text-muted">No amounts were calculated.</p>
        ) : (
          <table className="w-full">
            <thead className="sr-only">
              <tr><th>Step</th><th>Clause</th><th>Change</th><th>Balance</th></tr>
            </thead>
            <tbody>
              {adjudication.waterfall.map((step, i) => (
                <tr key={i} className="border-b border-line">
                  <td className="py-1">
                    {step.label}
                    <div aria-hidden className="mt-0.5 h-1 rounded bg-accent" style={{ width: `${adjudication.totalBilled ? (step.balance / adjudication.totalBilled) * 100 : 0}%` }} />
                  </td>
                  <td className="px-2 whitespace-nowrap">{step.clause && clauseButton(step.clause)}</td>
                  <td className="px-2 text-right whitespace-nowrap text-muted">{i > 0 && inr(step.amount)}</td>
                  <td className="text-right font-medium whitespace-nowrap">{inr(step.balance)}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="py-1" colSpan={3}>Payable</td>
                <td className="text-right">{inr(adjudication.payableAmount)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="lines">
        <h2 id="lines" className="mb-2 font-semibold">Line items</h2>
        {extracted.lineItems.length === 0 ? (
          <p className="text-muted">No line items were extracted.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th className="py-1">Item (opens the source)</th>
                  <th className="px-2 text-right">Billed</th>
                  <th className="px-2 text-right">Payable</th>
                  <th>Deduction reason and clause</th>
                </tr>
              </thead>
              <tbody>
                {extracted.lineItems.map((item) => {
                  const result = lines.get(item.id);
                  const key = `line:${item.id}`;
                  return (
                    <tr key={item.id} className={cn("border-b border-line align-top", active === key && "bg-accent-soft")}>
                      <td className="py-1">
                        <button type="button" aria-pressed={active === key} onClick={() => onOpen(key, item.source)} className="text-left text-accent underline-offset-2 hover:underline">
                          {item.description}
                        </button>
                        <span className="block text-xs text-muted">{humanise(item.category)}</span>
                      </td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{inr(result?.billedAmount ?? item.billedAmount)}</td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{inr(result?.payableAmount)}</td>
                      <td className="py-1">
                        {result && (
                          <>
                            {result.deductionAmount > 0 && <span className="mr-1 font-medium text-warn">Less {inr(result.deductionAmount)}.</span>}
                            <span className="mr-1 text-muted">{result.reason}</span>
                            {clauseButton(result.clause)}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {clause && (
        <Dialog title={`Policy clause ${clause}${detail.plan ? ` (${humanise(detail.plan)} plan)` : ""}`} onClose={() => setClause(undefined)}>
          <p>{detail.clauses[clause] ?? "The wording of this clause is not available."}</p>
          {citation && (
            <div className="mt-3 border-t border-line pt-3">
              <p className="text-xs font-semibold text-muted">How it applies here (model wording)</p>
              <p>{citation.explanation}</p>
            </div>
          )}
        </Dialog>
      )}
    </div>
  );
}
