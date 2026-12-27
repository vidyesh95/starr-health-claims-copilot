import type { Provenance } from "@starr/contracts";
import { useMutation } from "@tanstack/react-query";
import { FileSearch } from "lucide-react";
import { useState } from "react";
import { Badge, Button, Choices, cn, decisions, Dialog, Disc, Notice, Spinner, toneClass } from "../components/ui.tsx";
import { api, type ClaimDetail, queryClient } from "../lib/api.ts";
import { day, humanise, inr, inrExact } from "../lib/format.ts";
import { networkOptions } from "../pages/upload.tsx";

export type OpenSource = (key: string, source: Provenance) => void;

const FIELDS = {
  patientName: "Patient",
  patientAge: "Age",
  hospitalName: "Hospital",
  diagnosis: "Illness",
  admissionDate: "Admitted",
  dischargeDate: "Discharged",
  statedTotal: "Total on the bill",
} as const;
const MORE_FIELDS = {
  procedureName: "Treatment",
  dayCareMentioned: "Says day care",
  policyNumber: "Policy number",
  billNumber: "Bill number",
} as const;
type FieldName = keyof typeof FIELDS | keyof typeof MORE_FIELDS;

/** The policy wording behind a deduction, opened from any clause link. */
function ClauseDialog({ detail, clause, onClose }: { detail: ClaimDetail; clause: string; onClose: () => void }) {
  const citation = detail.citations.find((c) => c.clause === clause);
  return (
    <Dialog title={`Policy clause ${clause}${detail.plan ? `, ${humanise(detail.plan)} plan` : ""}`} onClose={onClose}>
      {citation && (
        <div className="mb-5">
          <h3 className="font-semibold">What it means here</h3>
          <p>{citation.explanation}</p>
          <p className="mt-1 text-sm text-muted">Written by AI. The amount itself comes from fixed rules.</p>
        </div>
      )}
      <h3 className="font-semibold">What the policy says</h3>
      <p>{detail.clauses[clause] ?? "The wording of this clause is not available."}</p>
    </Dialog>
  );
}

const ClauseLink = ({ id, onClick }: { id: string; onClick: (id: string) => void }) => (
  <button type="button" onClick={() => onClick(id)} className="rounded font-medium whitespace-nowrap text-accent-strong underline underline-offset-4">
    See clause {id}
  </button>
);

const NotReady = () => <p className="p-6 text-muted">The result will appear here when the papers have been read.</p>;

export function Adjudication({ detail, active, onOpen, onWarnings }: { detail: ClaimDetail; active?: string; onOpen: OpenSource; onWarnings: () => void }) {
  const { extracted, adjudication, claim } = detail;
  const [clause, setClause] = useState<string>();
  const network = useMutation({
    mutationFn: (value: string) => api<ClaimDetail>(`/claims/${claim.id}/network`, { network: value }),
    onSuccess: (data) => {
      queryClient.setQueryData(["claim", claim.id], data);
      void queryClient.invalidateQueries({ queryKey: ["claims"] });
    },
  });
  if (!extracted || !adjudication) return <NotReady />;

  const { decision, payableAmount, totalBilled } = adjudication;
  const { tone, icon } = decisions[decision];
  const warnings = adjudication.fraudSignals.length;
  const notPaid = totalBilled - payableAmount;

  const field = (name: FieldName, label: string) => {
    const { value, source, confidence } = extracted[name];
    const key = `field:${name}`;
    const text =
      value === null ? "Not found"
      : name === "statedTotal" ? inrExact(value as number)
      : typeof value === "boolean" ? (value ? "Yes" : "No")
      : name.endsWith("Date") ? day(String(value)) : String(value);
    const body = (
      <>
        <span className="block text-sm text-muted">{label}</span>
        <span className={cn("block font-medium break-words", value === null && "text-muted")}>{text}</span>
        {value !== null && confidence < 0.7 && <span className="mt-1 block"><Badge tone="warn">Please check</Badge></span>}
      </>
    );
    return source ? (
      <button
        key={name}
        type="button"
        aria-pressed={active === key}
        onClick={() => onOpen(key, source)}
        className={cn("group relative rounded-xl px-3 py-2 pr-10 text-left transition-colors duration-150 hover:bg-accent-soft", active === key && "bg-warn-soft hover:bg-warn-soft")}
      >
        {body}
        <FileSearch aria-hidden className="absolute top-3 right-3 size-5 text-accent" />
      </button>
    ) : (
      <div key={name} className="px-3 py-2">{body}<span className="sr-only">No source page</span></div>
    );
  };

  return (
    <div className="space-y-9 px-4 py-6 sm:px-6">
      <section aria-labelledby="result">
        <div className={cn("flex gap-4 rounded-3xl @max-xs:flex-col p-5 sm:p-6", toneClass(tone))}>
          <Disc tone={tone}>{icon}</Disc>
          <div className="min-w-0 text-ink">
            <p className="font-medium">We suggest</p>
            <h2 id="result" className="text-3xl font-semibold tracking-tight text-balance">
              {decision === "reject" ? "Don't pay this claim" : decision === "query" ? "Check this claim first" : `Pay ${inr(payableAmount)}`}
            </h2>
            <p className="mt-1">
              {decision === "query"
                ? `If everything turns out fine, the amount is ${inr(payableAmount)} of ${inr(totalBilled)}.`
                : decision === "reject"
                  ? `The bill is ${inr(totalBilled)}. None of it is covered.`
                  : notPaid > 0 ? `The bill is ${inr(totalBilled)}. ${inr(notPaid)} of it is not covered.` : "The whole bill is covered."}
            </p>
            {warnings > 0 && <Button className="mt-4 h-auto min-h-11 py-2 whitespace-normal" onClick={onWarnings}>See {warnings === 1 ? "the warning" : `${warnings} warnings`}</Button>}
          </div>
        </div>
        <h3 className="mt-6 text-lg font-semibold">Why</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 marker:text-accent">
          {adjudication.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </section>

      <section className={cn(claim.network === null && "rounded-3xl bg-warn-soft p-5")}>
        <Choices
          name="network"
          legend={<span className="inline-flex items-center gap-2 text-lg">Is this hospital in Starr's network? {network.isPending && <Spinner />}</span>}
          options={networkOptions}
          value={claim.network === null ? "unknown" : claim.network ? "yes" : "no"}
          disabled={claim.status !== "ready" || network.isPending || detail.coreBusy !== null}
          onChange={(value) => network.mutate(value)}
        />
        <p className="mt-2 text-sm text-muted">
          The answer can change the amount.{claim.officerDecision && " Changing it clears the decision already made."}
        </p>
        {network.isError && <Notice tone="bad">{network.error.message}</Notice>}
      </section>

      {adjudication.waterfall.length > 0 && (
        <section aria-labelledby="waterfall">
          <h2 id="waterfall" className="text-lg font-semibold">From the bill to the amount</h2>
          <div className="mt-2 overflow-x-auto">
          <table className="w-full">
            <thead className="sr-only">
              <tr><th>Step</th><th>Taken off</th><th>Left to pay</th></tr>
            </thead>
            <tbody>
              {adjudication.waterfall.map((step, i) => (
                <tr key={i} className="border-b border-line align-top">
                  <td className="py-3 pr-4">
                    <span className="font-medium">{step.label}</span> {step.clause && <ClauseLink id={step.clause} onClick={setClause} />}
                    <div aria-hidden className="mt-2 h-2.5 rounded-full bg-surface">
                      <div className={cn("h-full rounded-full", i === adjudication.waterfall.length - 1 ? "bg-ok-solid" : "bg-accent")} style={{ width: `${totalBilled ? (step.balance / totalBilled) * 100 : 0}%` }} />
                    </div>
                  </td>
                  <td className="px-2 py-3 text-right whitespace-nowrap text-bad">{i > 0 && step.amount !== 0 && inr(step.amount)}</td>
                  <td className="py-3 pl-2 text-right font-medium whitespace-nowrap">{inr(step.balance)}</td>
                </tr>
              ))}
              <tr className="text-lg font-semibold">
                <td className="py-3" colSpan={2}>Amount to pay</td>
                <td className="py-3 text-right whitespace-nowrap">{inr(payableAmount)}</td>
              </tr>
            </tbody>
          </table>
          </div>
        </section>
      )}

      <section aria-labelledby="fields">
        <h2 id="fields" className="text-lg font-semibold">What the papers say</h2>
        <p className="text-muted">Press any detail to see it on the page.</p>
        <div className="-mx-3 mt-2 grid grid-cols-1 gap-1 @md:grid-cols-2">
          {(Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((name) => field(name, FIELDS[name]))}
        </div>
        <details className="mt-2" open={Object.keys(MORE_FIELDS).some((name) => active === `field:${name}`) || undefined}>
          <summary className="w-fit rounded-lg py-2.5 font-medium text-accent-strong">More details</summary>
          <div className="-mx-3 grid grid-cols-1 gap-1 @md:grid-cols-2">
            {(Object.keys(MORE_FIELDS) as (keyof typeof MORE_FIELDS)[]).map((name) => field(name, MORE_FIELDS[name]))}
          </div>
        </details>
      </section>

      {clause && <ClauseDialog detail={detail} clause={clause} onClose={() => setClause(undefined)} />}
    </div>
  );
}

export function Bill({ detail, active, onOpen }: { detail: ClaimDetail; active?: string; onOpen: OpenSource }) {
  const { extracted, adjudication } = detail;
  const [clause, setClause] = useState<string>();
  if (!extracted || !adjudication) return <NotReady />;
  if (extracted.lineItems.length === 0) return <p className="p-6 text-muted">We found no items on the bill.</p>;
  const lines = new Map(adjudication.lines.map((line) => [line.lineItemId, line]));
  const covered = adjudication.lines.reduce((sum, line) => sum + line.payableAmount, 0);
  return (
    <div className="px-4 py-6 sm:px-6">
      <h2 className="text-lg font-semibold">Every item on the bill</h2>
      <p className="text-muted">Press an item to see it on the page.</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-line text-sm text-muted">
              <th className="py-2 font-medium">Item</th>
              <th className="px-3 text-right font-medium">Billed</th>
              <th className="pl-3 text-right font-medium">Covered</th>
            </tr>
          </thead>
          <tbody>
            {extracted.lineItems.map((item) => {
              const result = lines.get(item.id);
              const key = `line:${item.id}`;
              const cut = (result?.deductionAmount ?? 0) > 0;
              return (
                <tr key={item.id} className={cn("border-b border-line align-top", active === key && "bg-warn-soft")}>
                  <td className="py-3 pr-2">
                    <button type="button" aria-pressed={active === key} onClick={() => onOpen(key, item.source)} className="rounded text-left font-medium text-accent-strong underline-offset-4 hover:underline">
                      {item.description}
                    </button>
                    {result && (
                      <p className="text-sm text-muted">
                        {cut && <span className="font-semibold text-bad">{inr(result.deductionAmount)} taken off. </span>}
                        {result.reason === "Payable" ? "Covered." : result.reason} <ClauseLink id={result.clause} onClick={setClause} />
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">{inr(result?.billedAmount ?? item.billedAmount)}</td>
                  <td className={cn("py-3 pl-3 text-right font-semibold whitespace-nowrap", cut && "text-bad")}>{inr(result?.payableAmount)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="py-3">Total</td>
              <td className="px-3 py-3 text-right whitespace-nowrap">{inr(adjudication.totalBilled)}</td>
              <td className="py-3 pl-3 text-right whitespace-nowrap">{inr(covered)}</td>
            </tr>
            {covered !== adjudication.payableAmount && (
              <tr className="border-t border-line text-lg font-semibold">
                <td className="py-3" colSpan={2}>Amount to pay, after limits and the patient's share</td>
                <td className="py-3 pl-3 text-right whitespace-nowrap">{inr(adjudication.payableAmount)}</td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>
      {clause && <ClauseDialog detail={detail} clause={clause} onClose={() => setClause(undefined)} />}
    </div>
  );
}
