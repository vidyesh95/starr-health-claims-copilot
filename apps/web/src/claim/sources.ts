import type { Provenance } from "@starr/contracts";
import type { ClaimDetail } from "../lib/api.ts";

/** Turns the URL's highlight key back into the provenance it points at. */
export function resolveSource(detail: ClaimDetail, key: string | undefined): Provenance | null {
  if (!key) return null;
  const [kind, a = "", b = ""] = key.split(":");
  const { extracted, adjudication } = detail;
  if (kind === "field") {
    const field = extracted?.[a as keyof typeof extracted];
    return field && !Array.isArray(field) ? field.source : null;
  }
  if (kind === "line") return extracted?.lineItems.find((l) => l.id === key.slice(5))?.source ?? null;
  if (kind === "identity") return extracted?.identities[Number(a)]?.source ?? null;
  if (kind === "fraud") return adjudication?.fraudSignals[Number(a)]?.evidence[Number(b)] ?? null;
  return null;
}
