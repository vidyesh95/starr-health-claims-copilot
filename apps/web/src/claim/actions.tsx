import type { Decision } from "@starr/contracts";
import { useMutation } from "@tanstack/react-query";
import { Check, CircleCheck, Send } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Choices, cn, decisions, Dialog, inputClass, Notice } from "../components/ui.tsx";
import { api, type ClaimDetail, queryClient } from "../lib/api.ts";
import { inr } from "../lib/format.ts";
import { useCoreAction } from "./audit.tsx";

/** One step at a time: first decide, then send the decision to the core system. */
export function ActionBar({ detail, onPushed }: { detail: ClaimDetail; onPushed: () => void }) {
  const { claim, adjudication, coreBusy } = detail;
  const [dialog, setDialog] = useState<"override" | "query">();
  const status = useRef<HTMLDivElement>(null);
  const decide = useMutation({
    mutationFn: (body: object) => api<ClaimDetail>(`/claims/${claim.id}/decision`, body),
    onSuccess: (data) => {
      // The button just pressed goes away, so move focus to the outcome.
      status.current?.focus({ preventScroll: true });
      queryClient.setQueryData(["claim", claim.id], data);
      void queryClient.invalidateQueries({ queryKey: ["claims"] });
      void queryClient.invalidateQueries({ queryKey: ["metrics"] });
      setDialog(undefined);
    },
  });
  const push = useCoreAction(claim.id, "push");
  if (claim.status !== "ready" || !adjudication) return null;

  const locked = coreBusy !== null;
  const pushed = detail.submissions[0];
  const alreadyPushed =
    pushed?.referenceNumber != null && pushed.decision === claim.officerDecision && pushed.payableAmount === claim.officerPayable;
  const suggested = adjudication.decision;
  const open = (kind: "override" | "query") => {
    decide.reset();
    setDialog(kind);
  };

  return (
    <div className="border-t border-line bg-white px-4 py-3 phone:sticky phone:bottom-0 phone:z-20 sm:px-6">
      {!dialog && (decide.isError || push.isError) && (
        <div className="mb-3"><Notice tone="bad">{decide.error?.message ?? push.error?.message}</Notice></div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div ref={status} tabIndex={-1} className={cn("mr-auto pr-4", !claim.officerDecision && "max-lg:sr-only")} role="status">
          {claim.officerDecision ? (
            <>
              <p className="flex items-center gap-2 text-lg font-semibold">
                <CircleCheck aria-hidden className="size-6 text-ok-solid" />
                {decisions[claim.officerDecision].done}
                {(claim.officerPayable ?? 0) > 0 && `, ${inr(claim.officerPayable)}`}
              </p>
              <p className="text-sm text-muted">
                {coreBusy === "push" ? "Sending to Starr's system" : alreadyPushed ? `Sent to Starr's system, reference ${pushed.referenceNumber}` : "Last step: send this to Starr's system"}
              </p>
            </>
          ) : (
            <>
              <p className="text-lg font-semibold">What would you like to do?</p>
              <p className="text-sm text-muted">{suggested === "query" ? "Look at the reasons, then choose." : claim.network === null ? "Answer the hospital network question first, if you can." : "You can change this later."}</p>
            </>
          )}
        </div>

        {/* On a phone the buttons share the width, with the main one on top. */}
        <div className="flex flex-wrap items-center gap-2 max-lg:w-full max-lg:justify-end phone:*:flex-1 phone:*:px-3">
        {claim.officerDecision ? (
          <>
            <Button variant="ghost" disabled={locked} onClick={() => open("override")}>Change decision</Button>
            {!alreadyPushed && (
              <Button variant="primary" className="h-12 px-6" busy={push.isPending || coreBusy === "push"} disabled={locked} onClick={() => push.mutate(undefined, { onSuccess: onPushed })}>
                <Send aria-hidden className="size-5" /> Send to Starr
              </Button>
            )}
          </>
        ) : (
          <>
            <Button disabled={locked} className="h-12" variant={suggested === "query" ? "primary" : "outline"} onClick={() => open("query")}><span>Ask for more<span className="phone:sr-only"> information</span></span></Button>
            <Button disabled={locked} className="h-12" onClick={() => open("override")}>{suggested === "query" ? "Decide anyway" : "Change it"}</Button>
            {suggested !== "query" && (
              <Button
                variant="primary"
                className="h-12 px-6 phone:order-first phone:text-lg max-md:basis-full!"
                busy={decide.isPending && !dialog}
                disabled={locked}
                onClick={() => decide.mutate({ action: "approve", expectedPayable: adjudication.payableAmount })}
              >
                <Check aria-hidden className="size-5" /> {suggested === "reject" ? "Agree, don't pay" : `Approve ${inr(adjudication.payableAmount)}`}
              </Button>
            )}
          </>
        )}
        </div>
      </div>

      {dialog && (
        <Dialog title={dialog === "override" ? "Your decision" : "Ask for more information"} onClose={() => setDialog(undefined)}>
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

const choices = [["approve", "Approve"], ["partial", "Pay part"], ["reject", "Don't pay"], ["query", "Ask for more"]] as const satisfies readonly (readonly [Decision, string])[];

function DecisionForm({
  kind, suggested, busy, error, onSubmit,
}: {
  kind: "override" | "query";
  suggested: { decision: Decision; payableAmount: number; totalBilled: number };
  busy: boolean;
  error?: string;
  onSubmit: (body: object) => void;
}) {
  const [decision, setDecision] = useState<Decision>(suggested.decision !== "query" ? suggested.decision : suggested.payableAmount > 0 ? "partial" : "reject");
  const [amount, setAmount] = useState(String(suggested.payableAmount));
  const [reason, setReason] = useState("");
  const pays = decision === "approve" || decision === "partial";
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(kind === "query" ? { action: "query", reason } : { action: "override", decision, payableAmount: pays ? Number(amount) : 0, reason });
      }}
    >
      {kind === "override" && (
        <>
          <p className="text-muted">
            We suggested: {decisions[suggested.decision].label.toLowerCase()}, {inr(suggested.payableAmount)} of {inr(suggested.totalBilled)}.
          </p>
          <Choices name="decision" legend="What should happen?" options={choices} value={decision} onChange={setDecision} />
          {pays && (
            <label className="flex flex-col gap-1.5 font-semibold">
              Amount to pay, in rupees
              <input type="number" min={1} max={suggested.totalBilled} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputClass} text-lg font-normal`} />
            </label>
          )}
        </>
      )}
      <label className="flex flex-col gap-1.5 font-semibold">
        {kind === "query" ? "What do you need from the hospital or patient?" : "Why?"}
        <textarea
          required
          minLength={5}
          maxLength={2000}
          rows={3}
          value={reason}
          placeholder={kind === "query" ? "For example: a clearer copy of the final bill" : "A short reason, so others can understand"}
          onChange={(e) => setReason(e.target.value)}
          className={cn(inputClass, "h-auto py-3 font-normal placeholder:text-muted")}
        />
        <span className="text-sm font-normal text-muted">Saved in the claim's history with your name.</span>
      </label>
      {error && <Notice tone="bad">{error}</Notice>}
      <Button type="submit" variant="primary" className="h-12" busy={busy}>
        {kind === "query" ? "Save request" : "Save decision"}
      </Button>
    </form>
  );
}
