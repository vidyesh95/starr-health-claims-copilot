import type { LineCategory, LineItem } from "./types.ts";

/**
 * First match wins, so what an item *is* beats where or for whom it was used:
 * "OT consumables" is a consumable, "Anaesthesia drugs" pharmacy, "ICU nursing" nursing.
 */
const RULES: readonly (readonly [LineCategory, RegExp])[] = [
  // Clause 5.1, closed list.
  ["non_payable", /admission (kit|pack)|toiletr|attend[ae]nt|documentation|\bgloves?\b|tele ?phone|\bphone (charge|bill|call)|cosmetic/],
  ["pharmacy", /pharmacy|medicine|\bdrugs?\b|\binjections?\b|\biv fluids?\b/],
  ["implant", /implant|\biol\b|intra ?ocular|\blens\b|\bstent|prosthes|\bmesh\b/],
  ["consumable", /consumable|disposable|syringe|dressing/],
  ["diagnostic", /diagnostic|investigation|patholog|radiolog|\blab(oratory)?\b|x ?ray|\bscan\b|\bct\b|\bmri\b|ultra ?sound|\busg\b|\becg\b|\becho\b|\btests?\b|biometry/],
  ["nursing", /nurs/],
  ["anaesthetist", /ana?esthe/],
  ["surgeon", /surgeon|surgery fee|surgical fee/],
  ["ot", /\bot\b|\bo t\b|operation theat|theatre/],
  ["doctor_visit", /doctor|consult|physician|\bvisits?\b/],
  ["icu", /\bicu\b|\biccu\b|intensive care/],
  ["room", /\broom\b|\bward\b|\bbed charge|accommodation/],
];

export function categorizeLine(description: string): LineCategory {
  const text = description.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  return RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";
}

/** The extractor's category stands, except for the 5.1 list and where it could not decide. */
export function effectiveCategory(line: LineItem): LineCategory {
  const backstop = categorizeLine(line.description);
  if (backstop === "non_payable" || line.category === "other") return backstop;
  return line.category;
}
