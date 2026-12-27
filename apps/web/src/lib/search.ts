/** Typed URL state. Anything unrecognised is dropped rather than rejected. */
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]) =>
  allowed.includes(value as T) ? (value as T) : undefined;
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : undefined);

export const queueFilters = {
  status: ["queued", "processing", "ready", "failed"],
  decision: ["approve", "partial", "reject", "query"],
  claimType: ["inpatient", "daycare"],
  network: ["yes", "no", "unknown"],
  ruleVersion: ["v1_pre_2027", "v2_post_2027"],
  fraud: ["yes", "no"],
} as const;

/** Plain-language groups of the queue, worked out from the loaded claims. */
export const views = ["check", "ready", "reading", "done"] as const;
export type View = (typeof views)[number];

export interface QueueSearch {
  view?: View;
  q?: string;
  status?: (typeof queueFilters.status)[number];
  decision?: (typeof queueFilters.decision)[number];
  claimType?: (typeof queueFilters.claimType)[number];
  network?: (typeof queueFilters.network)[number];
  ruleVersion?: (typeof queueFilters.ruleVersion)[number];
  fraud?: (typeof queueFilters.fraud)[number];
}

export const queueSearch = (search: Record<string, unknown>): QueueSearch => ({
  view: oneOf(search.view, views),
  q: text(search.q) || undefined,
  status: oneOf(search.status, queueFilters.status),
  decision: oneOf(search.decision, queueFilters.decision),
  claimType: oneOf(search.claimType, queueFilters.claimType),
  network: oneOf(search.network, queueFilters.network),
  ruleVersion: oneOf(search.ruleVersion, queueFilters.ruleVersion),
  fraud: oneOf(search.fraud, queueFilters.fraud),
});

export const tabs = ["adjudication", "bill", "fraud", "chat", "audit"] as const;
export type Tab = (typeof tabs)[number];

export interface ClaimSearch {
  /** File id and 1-based page inside it. */
  file?: string;
  page?: number;
  /** What to highlight: field:<name>, line:<id>, identity:<i> or fraud:<signal>:<evidence>. */
  hl?: string;
  tab?: Tab;
  /** Phones only: the papers are open over the claim. */
  papers?: true;
}

export const claimSearch = (search: Record<string, unknown>): ClaimSearch => {
  const page = Number(search.page);
  return {
    file: text(search.file),
    page: Number.isInteger(page) && page > 0 ? page : undefined,
    hl: text(search.hl),
    tab: oneOf(search.tab, tabs),
    papers: search.papers === true || search.papers === "true" ? true : undefined,
  };
};
