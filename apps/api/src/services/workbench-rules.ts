/** The only place the workbench calls the rules engine. */
import type { Adjudication, ExtractedClaim, Policy, RuleVersion } from "@starr/contracts";
import { adjudicate } from "@starr/rules-engine";

export interface ReadjudicateInput {
  claim: ExtractedClaim;
  policy: Policy;
  network: boolean | null;
  ruleVersion: RuleVersion | undefined;
  previous: Adjudication;
}

/**
 * Deterministic re-run. Duplicate bills were found by looking across claims at processing
 * time, so those signals are carried over exactly as stored.
 */
export function readjudicate({ claim, policy, network, ruleVersion, previous }: ReadjudicateInput): Adjudication {
  const duplicates = previous.fraudSignals.filter((s) => s.flag === "duplicate_bill");
  const next = adjudicate({
    claim,
    policy,
    network,
    ruleVersion,
    duplicateMatches: duplicates.map((s) => ({ claimId: s.relatedClaimId ?? "unknown", evidence: s.evidence })),
  });
  // Restore the stored wording and links, which may differ from what was regenerated.
  const regenerated = next.fraudSignals.filter((s) => s.flag === "duplicate_bill");
  // Set by the worker when a page could not be read; new numbers do not make it readable.
  const unread = previous.reasons.filter((r) => r.startsWith("Pages that could not be read:"));
  return {
    ...next,
    decision: unread.length ? "query" : next.decision,
    fraudSignals: [...next.fraudSignals.filter((s) => s.flag !== "duplicate_bill"), ...duplicates],
    reasons: [...next.reasons.map((reason) => {
      const index = regenerated.findIndex((s) => reason === `${s.message} (clause 7.4)`);
      return index < 0 ? reason : `${duplicates[index]!.message} (clause 7.4)`;
    }), ...unread],
  };
}
