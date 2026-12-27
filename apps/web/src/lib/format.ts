const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export const inr = (amount: number | null | undefined) => (amount == null ? "-" : rupees.format(amount));
export const inrExact = (amount: number | null | undefined) => (amount == null ? "-" : paise.format(amount));

const dayOnly = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
/** "2026-10-05" as "5 Oct 2026"; anything else is shown as it was read. */
export const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? dayOnly.format(new Date(iso)) : iso);

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
export const when = (iso: string) => dateTime.format(new Date(iso));

export function duration(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  if (seconds < 3600) return Math.round(seconds / 60) === 1 ? "1 minute" : `${Math.round(seconds / 60)} minutes`;
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1)} hours`;
  return `${(seconds / 86_400).toFixed(1).replace(".0", "")} days`;
}

export const humanise = (value: string) => {
  const words = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const claimTypeLabel = (type: "inpatient" | "daycare" | null) =>
  type === null ? "-" : type === "daycare" ? "Day-care" : "Inpatient";
export const networkLabel = (network: boolean | null) =>
  network === null ? "Network not known" : network ? "Network hospital" : "Non-network hospital";
export const versionLabel = (version: string | null) =>
  version === null ? "-" : version === "v1_pre_2027" ? "Rules before 2027" : "Rules from 2027";

const steps: Record<string, string> = {
  queued: "Waiting in line",
  rasterize: "Opening the pages",
  read: "Reading the pages",
  verify: "Double-checking what we read",
  merge: "Putting the details together",
  adjudicating: "Working out the amount",
  explaining: "Writing the reasons",
  ready: "Ready to review",
};
export const stepLabel = (step: string) => steps[step] ?? humanise(step);
