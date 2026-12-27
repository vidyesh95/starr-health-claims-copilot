import type { RuleVersion } from "./types.ts";

/** ISO yyyy-mm-dd dates only; all arithmetic is in UTC so the host timezone cannot matter. */
const DAY_MS = 86_400_000;
const toUtc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS);

export const addDays = (iso: string, days: number) => toIso(toUtc(iso) + days * DAY_MS);

/** Calendar months, clamped to the month end (29 Feb + 12 months = 28 Feb). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return toIso(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
}

export function ageOn(dateOfBirth: string, date: string): number {
  const years = Number(date.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return date.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

/** M7: the version is decided by admission date. With no date the claim is queried under legacy rules. */
export function ruleVersionFor(admissionDate: string | null | undefined): RuleVersion {
  return admissionDate != null && admissionDate >= "2027-01-01" ? "v2_post_2027" : "v1_pre_2027";
}
