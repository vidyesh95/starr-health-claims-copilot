import { effectiveCategory } from "./categorize.ts";
import { addDays, addMonths, ageOn, daysBetween, ruleVersionFor } from "./dates.ts";
import { detectFraud, type FraudInput } from "./fraud.ts";
import type {
  AdjudicatedLine,
  Adjudication,
  ClaimType,
  Decision,
  DeductionCode,
  ExtractedClaim,
  LineCategory,
  LineItem,
  Plan,
  Policy,
  RuleVersion,
  WaterfallStep,
} from "./types.ts";

export interface AdjudicateInput extends FraudInput {
  /** True/false from the hook or officer, null when unknown. Only affects v2 claims. */
  network: boolean | null;
  /** The version saved with the claim; derived from the admission date when absent. */
  ruleVersion?: RuleVersion;
}

const ROOM_LIMITS: Record<Plan, (sumInsured: number) => { room: number; icu: number }> = {
  smart: (si) => ({ room: si / 100, icu: (si * 2) / 100 }),
  family: () => ({ room: 6000, icu: 12000 }),
  senior: () => ({ room: 5000, icu: 10000 }),
};
const CATARACT_CAP_PER_EYE: Record<Plan, number> = { smart: 40000, family: 35000, senior: 30000 };
const AGE_COPAY: Record<Plan, (age: number) => number> = {
  smart: (age) => (age >= 61 ? 10 : 0),
  family: () => 0,
  senior: () => 20,
};
const NON_NETWORK_COPAY = 15;
const MAX_COPAY = 30;
const APPROVE_MAX_DEDUCTION = 0.05;

const PROPORTIONATE = new Set<LineCategory>(["nursing", "doctor_visit", "surgeon", "anaesthetist", "ot"]);

const ACCIDENT = /\b(accident(al)?|fracture[ds]?|trauma(tic)?|injur(y|ies|ed)|rta|road traffic|dislocat\w*|burns?|(snake|dog)[ -]?bite|fall from|poisoning)\b/i;
const EXCLUDED = /\b(cosmetic|self[ -]?inflicted|self[ -]?harm|suicid\w*)\b/i;
const CATARACT = /cataract|phaco/i;
const BOTH_EYES = /\b(both eyes|bilateral|b\/l)\b/i;
const SPECIFIC_WAITING: readonly RegExp[] = [
  CATARACT,
  /inguinal.*hernia|hernia.*inguinal/i,
  /knee.*(replacement|arthroplasty)|\btkr\b/i,
  /hysterectomy/i,
  /(kidney|renal|ureter(ic)?) (stones?|calcul(us|i))|nephrolithiasis|urolithiasis|lithotripsy|\bpcnl\b/i,
];

const isRoom = (category: LineCategory) => category === "room" || category === "icu";

function roomDays(line: LineItem, claim: ExtractedClaim): number {
  const written = /(\d+)\s*days?\b/i.exec(line.description);
  if (written && Number(written[1]) > 0) return Number(written[1]);
  if (line.quantity != null && line.quantity > 0) return line.quantity;
  if (line.rate != null && line.rate > 0) return Math.max(1, Math.round(line.billedAmount / line.rate));
  const { admissionDate, dischargeDate } = claim;
  if (admissionDate.value === null || dischargeDate.value === null) return 1;
  return Math.max(1, daysBetween(admissionDate.value, dischargeDate.value));
}

interface Exclusion {
  clause: string;
  code: DeductionCode;
  reason: string;
}

/** A claim-wide bar to payment (5.2, 3.1, 3.2), if any. */
function findExclusion(condition: string, admission: string | null, policy: Policy): Exclusion | null {
  if (EXCLUDED.test(condition)) {
    return { clause: "5.2", code: "non_payable_item", reason: "Cosmetic treatment or self-inflicted injury is excluded (clause 5.2)" };
  }
  if (admission === null) return null;
  const start = policy.firstPolicyStartDate;
  // "Within 30 days" includes day 30. Admissions before the start date are never covered.
  if (admission < start || (daysBetween(start, admission) <= 30 && !ACCIDENT.test(condition))) {
    return { clause: "3.1", code: "waiting_period", reason: `Admission within the 30-day initial waiting period from ${start} (clause 3.1)` };
  }
  // Payable from the 24-month anniversary itself.
  if (SPECIFIC_WAITING.some((p) => p.test(condition)) && admission < addMonths(start, 24)) {
    return { clause: "3.2", code: "waiting_period", reason: `Condition has a 24-month waiting period from ${start} (clause 3.2)` };
  }
  return null;
}

export function adjudicate(input: AdjudicateInput): Adjudication {
  const { claim, policy, network } = input;
  const admission = claim.admissionDate.value;
  const printedDischarge = claim.dischargeDate.value;
  const ruleVersion = input.ruleVersion ?? ruleVersionFor(admission);
  const isV2 = ruleVersion === "v2_post_2027";

  // Day-care only on the summary's words or same-day dates, never from a procedure list.
  const claimType: ClaimType =
    isV2 && (claim.dayCareMentioned.value === true || (admission !== null && admission === printedDischarge))
      ? "daycare"
      : "inpatient";

  const condition = [claim.diagnosis.value, claim.procedureName.value].filter(Boolean).join("; ");
  const exclusion = findExclusion(condition, admission, policy);

  const items = claim.lineItems.map((line) => ({
    line,
    category: effectiveCategory(line),
    billed: Math.round(line.billedAmount),
  }));

  // ---------- 4.1 room cap, and the ratio 4.2 applies ----------
  const limits = ROOM_LIMITS[policy.plan](policy.sumInsured);
  let roomCharged = 0;
  let roomAllowed = 0;
  let billedRoomDays = 0;
  const roomCaps = new Map<LineItem, number>();
  for (const { line, category } of items) {
    if (!isRoom(category)) continue;
    const days = roomDays(line, claim);
    const allowed = Math.min(line.billedAmount, limits[category === "icu" ? "icu" : "room"] * days);
    roomCaps.set(line, allowed);
    roomCharged += line.billedAmount;
    roomAllowed += allowed;
    billedRoomDays += days;
  }
  // With several room lines (ward plus ICU) the ratio is taken over all of them together.
  const overLimit = roomAllowed < roomCharged;

  // ---------- Line by line ----------
  const lines: AdjudicatedLine[] = items.map(({ line, category, billed }) => {
    const result = (payable: number, code: DeductionCode, clause: string, reason: string): AdjudicatedLine => ({
      lineItemId: line.id,
      billedAmount: billed,
      payableAmount: payable,
      deductionAmount: billed - payable,
      deductionCode: code,
      clause,
      reason,
    });
    if (category === "non_payable") {
      return result(0, "non_payable_item", "5.1", "Non-payable item (clause 5.1)");
    }
    if (exclusion) return result(0, exclusion.code, exclusion.clause, exclusion.reason);
    if (claimType === "inpatient") {
      const cap = roomCaps.get(line);
      if (cap !== undefined && cap < line.billedAmount) {
        return result(Math.round(cap), "room_rent_cap", "4.1", "Room rent above the daily limit (clause 4.1)");
      }
      if (overLimit && PROPORTIONATE.has(category)) {
        const payable = Math.round((line.billedAmount * roomAllowed) / roomCharged);
        return result(payable, "proportionate_deduction", "4.2", "Reduced in proportion to the room rent limit (clause 4.2)");
      }
    }
    return result(billed, "none", "2.1", "Payable");
  });

  // ---------- Claim-level waterfall ----------
  const totalBilled = lines.reduce((sum, l) => sum + l.billedAmount, 0);
  let balance = lines.reduce((sum, l) => sum + l.payableAmount, 0);
  const waterfall: WaterfallStep[] = [{ label: "Total billed", amount: totalBilled, balance: totalBilled, clause: null }];
  const clauses = new Set(lines.filter((l) => l.deductionAmount > 0).map((l) => l.clause));
  const reasons = [`Claim type: ${claimType}`, ...new Set(lines.filter((l) => l.deductionAmount > 0).map((l) => l.reason))];

  /** `amount` in the waterfall is the signed change to the balance. */
  const step = (label: string, next: number, clause: string | null, reason?: string) => {
    if (next >= balance) return;
    waterfall.push({ label, amount: next - balance, balance: next, clause });
    balance = next;
    if (clause) clauses.add(clause);
    if (reason) reasons.push(reason);
  };

  if (balance < totalBilled) {
    waterfall.push({ label: "Line deductions", amount: balance - totalBilled, balance, clause: null });
  }

  if (CATARACT.test(condition)) {
    const eyes = BOTH_EYES.test(condition) ? 2 : 1;
    const cap = CATARACT_CAP_PER_EYE[policy.plan] * eyes;
    step("Cataract sub-limit", Math.min(balance, cap), "4.3", `Cataract sub-limit INR ${cap} (clause 4.3)`);
  }

  // The sum insured is the most that is admissible (1.3), and 6.1 takes co-pay "after all other
  // deductions and sub-limits", so the cap comes first and the member shares the capped amount.
  step("Sum insured cap", Math.min(balance, policy.sumInsured), "1.3", `Limited to the sum insured INR ${policy.sumInsured} (clause 1.3)`);

  // ---------- Co-pay, last ----------
  const age = admission === null ? policy.age : ageOn(policy.dateOfBirth, admission);
  const ageCopay = AGE_COPAY[policy.plan](age);
  const networkCopay = isV2 && network === false ? NON_NETWORK_COPAY : 0;
  const copayPercent = Math.min(MAX_COPAY, ageCopay + networkCopay);
  const parts = [
    ageCopay ? `${ageCopay}% under clause 6.1` : "",
    networkCopay ? `${networkCopay}% non-network hospital` : "",
    ageCopay + networkCopay > MAX_COPAY ? `capped at ${MAX_COPAY}%` : "",
  ].filter(Boolean);
  step(
    `Co-pay ${copayPercent}%`,
    Math.round((balance * (100 - copayPercent)) / 100),
    ageCopay ? "6.1" : null,
    `Co-pay ${copayPercent}% (${parts.join(", ")})`,
  );
  if (isV2 && network === null) {
    reasons.push("Hospital network status is unknown: no non-network co-pay applied; an officer should confirm it");
  }
  // policy.age is the age today, so one year of drift from the age at admission is expected.
  if (Math.abs(age - policy.age) > 1) {
    reasons.push(`Date of birth gives age ${age} at admission but the policy record says ${policy.age}; date of birth used`);
  }

  // ---------- Decision ----------
  const fraudSignals = detectFraud(input);
  reasons.push(...fraudSignals.map((s) => `${s.message} (clause 7.4)`));

  const missing: string[] = [];
  if (admission === null) missing.push("admission date");
  if (lines.length === 0) missing.push("bill line items");
  if (missing.length) reasons.push(`Missing essential data: ${missing.join(", ")}`);

  let decision: Decision;
  if (fraudSignals.length || missing.length) decision = "query";
  else if (balance <= 0) decision = "reject";
  else if (totalBilled - balance <= totalBilled * APPROVE_MAX_DEDUCTION) decision = "approve";
  else decision = "partial";

  let effectiveDischargeDate = printedDischarge;
  if (admission !== null && printedDischarge !== null && printedDischarge < admission) {
    effectiveDischargeDate = billedRoomDays > 0 ? addDays(admission, Math.round(billedRoomDays)) : null;
  }

  return {
    ruleVersion,
    claimType,
    network,
    decision,
    totalBilled,
    payableAmount: balance,
    copayPercent,
    effectiveDischargeDate,
    lines,
    waterfall,
    clauses: [...clauses].sort(),
    reasons,
    fraudSignals,
  };
}
