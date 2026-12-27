import type { Decision } from "@starr/contracts";
import { useMutation } from "@tanstack/react-query";
import { Check, CircleHelp, PenLine, Send } from "lucide-react";
import { useState } from "react";
import { Button, DecisionBadge, Dialog, inputClass, Notice } from "../components/ui.tsx";
import { api, type ClaimDetail, queryClient } from "../lib/api.ts";
import { inr } from "../lib/format.ts";
import { useCoreAction } from "./audit.tsx";

export function ActionBar({ detail, onPushed }: { detail: ClaimDetail; onPushed: () => void }) {
  const { claim, adjudication, coreBusy } = detail;
  const [dialog, setDialog] = useState<"override" | "query">();
  const decide = useMutation({
    mutationFn: (body: object) => api<ClaimDetail>(`/claims/${claim.id}/decision`, body),
    onSuccess: (data) => {
      queryClient.setQueryData(["claim", claim.id], data);
      void queryClient.invalidateQueries({ queryKey: ["claims"] });
      void queryClient.invalidateQueries({ queryKey: ["metrics"] });
      setDialog(undefined);
    },
  });
  const push = useCoreAction(claim.id, "push");
  const ready = claim.status === "ready" && adjudication !== null && coreBusy === null;
  const pushed = detail.submissions[0];
  const alreadyPushed =
    pushed?.referenceNumber != null && pushed.decision === claim.officerDecision && pushed.payableAmount === claim.officerPayable;
  const approveLabel = adjudication?.decision === "reject" ? "Approve rejection" : "Approve";

  const open = (kind: "override" | "query") => {
    decide.reset();
    setDialog(kind);
  };

  return (
    <div className="border-t border-line bg-white px-3 py-2 max-lg:sticky max-lg:bottom-0">
      {!dialog && (decide.isError || push.isError) && <Notice tone="bad">{decide.error?.message ?? push.error?.message}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex items-center gap-2" role="status">
          {claim.officerDecision ? (
            <>
              <span className="text-muted">Officer decision</span>
              <DecisionBadge decision={claim.officerDecision} />
              <strong>{inr(claim.officerPayable)}</strong>
            </>
          ) : (
            <span className="text-muted">
              {claim.status !== "ready" ? "Decisions open when processing finishes" : adjudication?.decision === "query" ? "Recommendation is a query, so approve is off" : "Not decided yet"}
            </span>
          )}
        </div>
        <Button
          variant={claim.officerDecision ? "outline" : "primary"}
          busy={decide.isPending && !dialog}
          disabled={!ready || adjudication?.decision === "query"}
          onClick={() => decide.mutate({ action: "approve", expectedPayable: adjudication!.payableAmount })}
        >
          <Check aria-hidden className="size-4" /> {approveLabel}
        </Button>
        <Button disabled={!ready} onClick={() => open("override")}>
          <PenLine aria-hidden className="size-4" /> Override
        </Button>
        <Button disabled={!ready} onClick={() => open("query")}>
          <CircleHelp aria-hidden className="size-4" /> Query
        </Button>
        <Button
          variant={claim.officerDecision && !alreadyPushed ? "primary" : "outline"}
          busy={push.isPending || coreBusy === "push"}
          disabled={!ready || !claim.officerDecision || alreadyPushed}
          title={claim.officerDecision ? undefined : "Decide the claim first"}
          onClick={() => push.mutate(undefined, { onSuccess: onPushed })}
        >
          <Send aria-hidden className="size-4" /> {coreBusy === "push" ? "Pushing" : alreadyPushed ? "Pushed to core" : "Push to core"}
        </Button>
      </div>

      {dialog && adjudication && (
        <Dialog title={dialog === "override" ? "Override the recommendation" : "Send back as query"} onClose={() => setDialog(undefined)}>
          <DecisionForm
            kind={dialog}
            suggested={adjudication}
            busy={decide.isPending}
            error={decide.error?.message}
            onSubmit={(body) => decide.mutate(body)}
          />
        </Dialog>
      )}
    </div>
  );
}

function DecisionForm({
  kind, suggested, busy, error, onSubmit,
}: {
  kind: "override" | "query";
  suggested: { decision: Decision; payableAmount: number; totalBilled: number };
  busy: boolean;
  error?: string;
  onSubmit: (body: object) => void;
}) {
  const [decision, setDecision] = useState<Decision>(suggested.decision);
  const [amount, setAmount] = useState(String(suggested.payableAmount));
  const [reason, setReason] = useState("");
  const pays = decision === "approve" || decision === "partial";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(kind === "query" ? { action: "query", reason } : { action: "override", decision, payableAmount: pays ? Number(amount) : 0, reason });
      }}
    >
      {kind === "override" && (
        <>
          <p className="text-muted">System recommends {suggested.decision} at {inr(suggested.payableAmount)} of {inr(suggested.totalBilled)} billed.</p>
          <label className="flex flex-col gap-1">
            New decision
            <select value={decision} onChange={(e) => setDecision(e.target.value as Decision)} className={inputClass}>
              <option value="approve">Approve</option>
              <option value="partial">Partial</option>
              <option value="reject">Reject</option>
              <option value="query">Query</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            Payable amount (whole rupees)
            <input type="number" min={pays ? 1 : 0} max={suggested.totalBilled} step={1} required disabled={!pays} value={pays ? amount : "0"} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
            {pays && <span className="text-xs text-muted">{inr(Number(amount))}</span>}
          </label>
        </>
      )}
      <label className="flex flex-col gap-1">
        {kind === "query" ? "What is needed from the hospital or member (required)" : "Reason (required, recorded in the audit trail)"}
        <textarea required minLength={5} maxLength={2000} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} className="rounded-md border border-line p-2" />
      </label>
      {error && <Notice tone="bad">{error}</Notice>}
      <Button type="submit" variant="primary" busy={busy} disabled={reason.trim().length < 5}>
        {kind === "query" ? "Send query" : "Record override"}
      </Button>
    </form>
  );
}
