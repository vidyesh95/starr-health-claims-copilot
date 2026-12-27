import type { LineCategory } from "@starr/contracts";

// Order matters: policy non-payables win, then the more specific role.
const PATTERNS: [LineCategory, RegExp][] = [
  ["non_payable", /admission\s*kit|toiletr|attend[ae]nt|documentation|\bgloves?\b|telephone|cosmetic/],
  ["icu", /\bi\.?c\.?u\b|intensive care|\biccu\b|\bhdu\b/],
  ["nursing", /nursing/],
  ["anaesthetist", /an(a)?esth(etist|esia|esiologist)/],
  ["surgeon", /surgeon|surgery (fee|charge)|surgical fee/],
  ["ot", /\bo\.?t\.?\b|operation theat(re|er)|theat(re|er) charge/],
  ["implant", /implant|intra.?ocular|\biol\b|\blens\b|\bstent\b|prosthes|pacemaker/],
  ["doctor_visit", /doctor|physician|consult(ation|ant)|\bvisit/],
  ["consumable", /consumable|disposable/],
  ["pharmacy", /pharmacy|medicine|\bdrugs?\b|injection|\btablets?\b|iv fluid/],
  ["diagnostic", /diagnos|\blab(oratory)?\b|x.?ray|\bscan\b|\bmri\b|\bct\b|ultrasound|\btests?\b|investigation|patholog|radiolog|\becg\b|biometry/],
  ["room", /\broom\b|\bbed\b|\bward\b/],
];

export function categorise(description: string, modelCategory: LineCategory): LineCategory {
  const text = description.toLowerCase();
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? modelCategory;
}
