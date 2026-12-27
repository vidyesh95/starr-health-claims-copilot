const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

export const inr = (amount: number | null | undefined) => (amount == null ? "-" : rupees.format(amount));
export const inrExact = (amount: number | null | undefined) => (amount == null ? "-" : paise.format(amount));

const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" });
export const when = (iso: string) => dateTime.format(new Date(iso));

export function duration(seconds: number | null): string {
  if (seconds === null) return "-";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) return `${(seconds / 3600).toFixed(1)} h`;
  return `${(seconds / 86_400).toFixed(1)} days`;
}

export const humanise = (value: string) => {
  const words = value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._]/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const claimTypeLabel = (type: "inpatient" | "daycare" | null) =>
  type === null ? "-" : type === "daycare" ? "Day-care" : "Inpatient";
export const networkLabel = (network: boolean | null) =>
  network === null ? "Network unknown" : network ? "Network" : "Non-network";
export const versionLabel = (version: string | null) =>
  version === null ? "-" : version === "v1_pre_2027" ? "v1" : "v2";
