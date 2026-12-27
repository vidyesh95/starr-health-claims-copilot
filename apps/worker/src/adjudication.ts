import type { Adjudication, ExtractedClaim, Policy, RuleVersion } from "@starr/contracts";
import { auditEvents, claimFiles, claimPages, claims, type Db } from "@starr/db";
import { adjudicate, billKey, ruleVersionFor, type DuplicateMatch } from "@starr/rules-engine";
import { and, count, eq, isNotNull, isNull, like, ne, sql } from "drizzle-orm";
import { fallbackCitation } from "./citations.ts";
import { updateIfCurrent, type ClaimRow } from "./pipeline.ts";

/** The workbench re-run looks for this wording, so the query survives a network change. */
const UNREAD_REASON = "Pages that could not be read:";

/** Letter-pair overlap, 0..1: tolerates a misread letter or two in a hospital name. */
export function similarity(a: string, b: string): number {
  const pairs = (s: string) => Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2));
  const [x, y] = [pairs(a), pairs(b)];
  if (!x.length || !y.length) return a === b ? 1 : 0;
  const rest = [...y];
  const shared = x.filter((p) => {
    const i = rest.indexOf(p);
    if (i >= 0) rest.splice(i, 1);
    return i >= 0;
  }).length;
  return (2 * shared) / (x.length + y.length);
}

export function claimBillKey(claim: ExtractedClaim): string | null {
  // The line sum, not the printed total: a tampered total must not hide a duplicate.
  const amount = claim.lineItems.reduce((sum, l) => sum + l.billedAmount, 0);
  return amount > 0 ? billKey(claim.hospitalName.value, claim.billNumber.value, amount) : null;
}

const matchFor = (other: Pick<ClaimRow, "externalId">, claim: ExtractedClaim): DuplicateMatch => ({
  claimId: other.externalId,
  evidence: [claim.billNumber.source, claim.statedTotal.source].filter((s) => s !== null),
});

/**
 * Network status of the same hospital on other claims. Null, so an officer sets it, when the
 * hospital is new or its claims disagree.
 */
async function networkFromHospital(tx: Pick<Db, "selectDistinct">, claimId: string, key: string): Promise<boolean | null> {
  const hospital = key.split("|")[0];
  if (!hospital) return null;
  const known = await tx
    .selectDistinct({ network: claims.network })
    .from(claims)
    .where(and(
      ne(claims.id, claimId), isNotNull(claims.network), sql`split_part(${claims.billKey}, '|', 1) = ${hospital}`,
    ));
  return known.length === 1 ? known[0]!.network : null;
}

/** When the core has no such policy there is nothing to adjudicate against, so an officer decides. */
export function withoutPolicy(claim: ExtractedClaim, network: boolean | null, ruleVersion: RuleVersion): Adjudication {
  const total = claim.lineItems.reduce((sum, l) => sum + Math.round(l.billedAmount), 0);
  return {
    ruleVersion, claimType: "inpatient", network, decision: "query", totalBilled: total, payableAmount: 0,
    copayPercent: 0, effectiveDischargeDate: claim.dischargeDate.value, lines: [], waterfall: [], clauses: [],
    reasons: ["Policy number was not found in the core system"], fraudSignals: [],
  };
}

/**
 * Computes and stores the numbers. One lock covers the duplicate lookup and the write, so two
 * claims carrying the same bill cannot miss each other; only the later claim is flagged.
 */
export async function adjudicateAndStore(
  db: Db,
  claim: ClaimRow,
  generation: string,
  extracted: ExtractedClaim,
  policy: Policy | null,
): Promise<Adjudication | null> {
  const key = claimBillKey(extracted);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('duplicate-bills', 0))`);
    // Row locks keep an officer's decision or network change from interleaving with these writes.
    const [current] = await tx.select().from(claims).where(eq(claims.id, claim.id)).for("update");
    if (!current) return null;
    // Saved once and reused, so a claim keeps its rules on every re-run.
    const ruleVersion = current.ruleVersion ?? ruleVersionFor(extracted.admissionDate.value);

    let others: ClaimRow[] = [];
    if (key) {
      const [hospital = "", number, amount] = key.split("|");
      const sameBill = await tx
        .select()
        .from(claims)
        .where(and(
          ne(claims.id, claim.id),
          // Test-hook traffic and officer uploads never flag each other.
          eq(claims.source, current.source),
          isNotNull(claims.billKey),
          like(claims.billKey, `%|${number}|${amount}`),
        ))
        .for("update");
      others = sameBill.filter((o) => similarity(hospital, o.billKey!.split("|")[0]!) >= 0.6);
    }
    const isEarlier = (o: ClaimRow) =>
      o.createdAt < current.createdAt || (+o.createdAt === +current.createdAt && o.id < current.id);

    const network = current.network ?? (key ? await networkFromHospital(tx, claim.id, key) : null);

    const computed = policy
      ? adjudicate({
          claim: extracted, policy, network, ruleVersion,
          duplicateMatches: others.filter(isEarlier).map((o) => matchFor(o, extracted)),
        })
      : withoutPolicy(extracted, network, ruleVersion);
    // An unread page, or a file with no usable page, may hold amounts, so the total cannot be trusted without an officer.
    const [unread] = await tx
      .select({ pages: count() })
      .from(claimFiles)
      .leftJoin(claimPages, eq(claimPages.fileId, claimFiles.id))
      .where(and(eq(claimFiles.claimId, claim.id), isNull(claimPages.raw)));
    const adjudication: Adjudication = unread?.pages
      ? { ...computed, decision: "query", reasons: [...computed.reasons, `${UNREAD_REASON} ${unread.pages}`] }
      : computed;

    const stored = await updateIfCurrent(
      tx, claim.id, generation,
      { policy, adjudication, network, ruleVersion, billKey: key, progressStep: "explaining", progressPercent: 90 },
      {
        action: "claim.adjudicated",
        detail: {
          ruleVersion, network, networkFrom: current.network === null && network !== null ? "hospital" : "claim",
          claimType: adjudication.claimType, decision: adjudication.decision,
          payableAmount: adjudication.payableAmount, fraudFlags: adjudication.fraudSignals.map((s) => s.flag),
        },
      },
    );
    if (!stored) return null;

    // A later claim may have finished first; flag it now unless an officer already decided.
    for (const later of others.filter((o) => !isEarlier(o))) {
      if (!later.adjudication || !later.extracted || !later.policy || later.officerDecision) continue;
      if (later.adjudication.fraudSignals.some((s) => s.relatedClaimId === current.externalId)) continue;
      const known = later.adjudication.fraudSignals.flatMap((s) =>
        s.relatedClaimId ? [{ claimId: s.relatedClaimId, evidence: s.evidence }] : [],
      );
      const updated = adjudicate({
        claim: later.extracted, policy: later.policy, network: later.network, ruleVersion: later.ruleVersion ?? undefined,
        duplicateMatches: [...known, matchFor(current, later.extracted)],
      });
      const citations = later.citations && [
        ...later.citations.filter((c) => c.clause !== "7.4"),
        fallbackCitation("7.4", later.policy.plan, updated),
      ];
      await tx.update(claims).set({ adjudication: updated, citations, updatedAt: new Date() }).where(eq(claims.id, later.id));
      await tx.insert(auditEvents).values({
        claimId: later.id, actor: "system", action: "claim.duplicate_found",
        detail: { relatedClaimId: current.externalId, decision: updated.decision },
      });
    }
    return adjudication;
  });
}
