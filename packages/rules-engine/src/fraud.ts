import type { DocumentIdentity, ExtractedClaim, FraudSignal, Policy, Provenance } from "./types.ts";

export interface DuplicateMatch {
  claimId: string;
  evidence: Provenance[];
}

export interface FraudInput {
  claim: ExtractedClaim;
  policy: Policy;
  /** Earlier claims carrying the same bill; the caller must not pass the claim itself or later ones. */
  duplicateMatches?: DuplicateMatch[];
}

const squash = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Identity of a bill across claims; null when any part is unknown, so unknowns never collide. */
export function billKey(
  hospital: string | null | undefined,
  billNumber: string | null | undefined,
  amount: number | null | undefined,
): string | null {
  const h = squash(hospital ?? "");
  const n = squash(billNumber ?? "");
  if (!h || !n || amount == null || !Number.isFinite(amount)) return null;
  return `${h}|${n}|${Math.round(amount)}`;
}

// ---------- Names ----------
const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "sri", "smt", "kumari", "master", "baby", "late"]);

const nameWords = (name: string) =>
  name.toLowerCase().split(/[^\p{L}\p{N}|]+/u).filter((w) => w && !TITLES.has(w));

/** Collapse glyphs that scans confuse: l/1/| as i ("Lyer"), 0 as o, "rn" as m. */
const deOcr = (word: string) =>
  word.replace(/[l1|]/g, "i").replace(/0/g, "o").replace(/5/g, "s").replace(/rn/g, "m");

function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const skipA = a.length >= b.length ? 1 : 0;
  const skipB = b.length >= a.length ? 1 : 0;
  return a.slice(i + skipA) === b.slice(i + skipB);
}

function sameWord(a: string, b: string): boolean {
  if (a.length === 1 || b.length === 1) return a[0] === b[0];
  const [x, y] = [deOcr(a), deOcr(b)];
  // Short surnames differ by one letter legitimately (Rao/Rai), so typos are forgiven from 5 letters.
  return x === y || (Math.min(x.length, y.length) >= 5 && withinOneEdit(x, y));
}

/** Every word of the shorter name needs its own partner in the longer one, in any order. */
function covers(short: string[], long: string[]): boolean {
  const [word, ...rest] = short;
  if (word === undefined) return true;
  return long.some((other, i) => sameWord(word, other) && covers(rest, long.toSpliced(i, 1)));
}

/**
 * True when both strings can name the same person. Tolerates initials, word order, missing words,
 * OCR slips and lost spaces; a different surname next to the same first name is a mismatch.
 */
export function compareNames(a: string, b: string): boolean {
  const [x, y] = [nameWords(a), nameWords(b)];
  if (!x.length || !y.length) return true;
  if (deOcr(x.join("")) === deOcr(y.join(""))) return true;
  return x.length <= y.length ? covers(x, y) : covers(y, x);
}

// ---------- Signals ----------
/** Handwritten prescriptions and unclassified pages are too noisy to accuse anyone with. */
const IDENTITY_PAGES = new Set(["bill", "discharge_summary", "id_card", "lab_report"]);
const MAX_AGE_GAP = 2;

function findPair(
  identities: DocumentIdentity[],
  conflicts: (a: DocumentIdentity, b: DocumentIdentity) => boolean,
): [DocumentIdentity, DocumentIdentity] | undefined {
  for (const [i, a] of identities.entries()) {
    const b = identities.slice(i + 1).find((other) => conflicts(a, other));
    if (b) return [a, b];
  }
  return undefined;
}

const sources = (...fields: { source: Provenance | null }[]) =>
  fields.flatMap((f) => (f.source ? [f.source] : []));

export function detectFraud({ claim, policy, duplicateMatches = [] }: FraudInput): FraudSignal[] {
  const signals: FraudSignal[] = [];

  const stated = claim.statedTotal.value;
  if (stated !== null && claim.lineItems.length > 0) {
    const sum = claim.lineItems.reduce((total, l) => total + l.billedAmount, 0);
    if (Math.abs(sum - stated) > Math.max(10, stated * 0.01)) {
      signals.push({
        flag: "total_mismatch",
        message: `Bill states INR ${stated} but its lines add to INR ${Math.round(sum)}`,
        evidence: sources(claim.statedTotal),
      });
    }
  }

  // No future-date check: 2027 admissions are legitimate under M7.
  const admission = claim.admissionDate.value;
  const discharge = claim.dischargeDate.value;
  if (admission !== null && discharge !== null && discharge < admission) {
    signals.push({
      flag: "impossible_dates",
      message: `Discharge date ${discharge} is before admission date ${admission}`,
      evidence: sources(claim.admissionDate, claim.dischargeDate),
    });
  }
  if (admission !== null && admission < policy.firstPolicyStartDate) {
    signals.push({
      flag: "impossible_dates",
      message: `Admission date ${admission} is before the first policy start date ${policy.firstPolicyStartDate}`,
      evidence: sources(claim.admissionDate),
    });
  }

  const identities = claim.identities.filter((id) => IDENTITY_PAGES.has(id.pageType));
  const names = findPair(identities, (a, b) => a.name !== null && b.name !== null && !compareNames(a.name, b.name));
  if (names) {
    signals.push({
      flag: "name_age_mismatch",
      message: `Patient name differs between documents: "${names[0].name}" and "${names[1].name}"`,
      evidence: names.map((id) => id.source),
    });
  }
  const ages = findPair(identities, (a, b) => a.age !== null && b.age !== null && Math.abs(a.age - b.age) > MAX_AGE_GAP);
  if (ages) {
    signals.push({
      flag: "name_age_mismatch",
      message: `Patient age differs between documents: ${ages[0].age} and ${ages[1].age}`,
      evidence: ages.map((id) => id.source),
    });
  }

  for (const match of duplicateMatches) {
    signals.push({
      flag: "duplicate_bill",
      message: `Same bill already submitted in claim ${match.claimId}`,
      evidence: match.evidence,
      relatedClaimId: match.claimId,
    });
  }

  return signals;
}
