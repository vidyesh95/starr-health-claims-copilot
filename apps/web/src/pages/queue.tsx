import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  createColumnHelper, flexRender, getCoreRowModel, getSortedRowModel, type SortingState, useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronRight, FilePlus2, Search, ShieldAlert, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, cn, DecisionBadge, decisions, inputClass, Loading, Mark, Notice, StatusBadge } from "../components/ui.tsx";
import { claimsQuery, type ClaimSummary, metricsQuery } from "../lib/api.ts";
import { usePageHeading } from "../lib/heading.ts";
import { claimTypeLabel, duration, inr, inrExact, versionLabel, when } from "../lib/format.ts";
import { type QueueSearch, queueFilters, type View, views } from "../lib/search.ts";
import { UploadDialog } from "./upload.tsx";

const route = getRouteApi("/");
const column = createColumnHelper<ClaimSummary>();

const viewOf = (claim: ClaimSummary): View => {
  if (claim.status === "failed") return "check";
  if (claim.status !== "ready") return "reading";
  if (claim.officerDecision) return "done";
  return claim.systemDecision === "query" ? "check" : "ready";
};
const viewLabels: Record<View, { label: string; dot: string; on: string }> = {
  check: { label: "Check first", dot: "bg-warn-solid", on: "border-warn-solid bg-warn-soft" },
  ready: { label: "Ready to decide", dot: "bg-ok-solid", on: "border-ok-solid bg-ok-soft" },
  reading: { label: "Being read", dot: "bg-accent", on: "border-accent bg-accent-soft" },
  done: { label: "Finished", dot: "bg-muted", on: "border-muted bg-surface" },
};

const columns = [
  column.accessor("patientName", {
    header: "Patient",
    cell: (c) => {
      const claim = c.row.original;
      return (
        <>
          {/* Stretched over the row, so a click anywhere opens the claim. */}
          <Link to="/claims/$claimId" params={{ claimId: claim.id }} className="text-lg font-semibold after:absolute after:inset-0">
            {c.getValue() ?? "New claim"}
          </Link>
          <div className="text-sm text-muted">
            {claim.hospitalName ?? `Policy ${claim.policyNumber}`}
            {claim.claimType && `, ${claimTypeLabel(claim.claimType).toLowerCase()}`}
          </div>
        </>
      );
    },
  }),
  column.accessor((r) => r.officerDecision ?? r.systemDecision, {
    id: "decision",
    header: "Suggestion",
    cell: (c) => {
      const claim = c.row.original;
      if (claim.status !== "ready") return <StatusBadge status={claim.status} percent={claim.progressPercent} />;
      return <DecisionBadge decision={c.getValue()} done={claim.officerDecision !== null} />;
    },
  }),
  column.accessor((r) => r.officerPayable ?? r.payableAmount, {
    id: "payable",
    header: "Amount to pay",
    cell: (c) =>
      c.getValue() === null ? null : (
        <>
          <div className="text-lg font-semibold">{inr(c.getValue())}</div>
          <div className="text-sm text-muted">of {inr(c.row.original.totalBilled)}</div>
        </>
      ),
  }),
  column.accessor("fraudCount", {
    header: "Watch out for",
    cell: (c) => {
      const claim = c.row.original;
      if (claim.status !== "ready") return null;
      const count = c.getValue();
      return (
        <div className="flex flex-wrap gap-1.5">
          {count > 0 && <Badge tone="bad" icon={<ShieldAlert aria-hidden />}>{count} {count > 1 ? "warnings" : "warning"}</Badge>}
          {claim.network === null && <Badge tone="warn" icon={<TriangleAlert aria-hidden />}>Hospital network?</Badge>}
          {count === 0 && claim.network !== null && <span data-clear className="inline-flex items-center gap-1.5 text-muted"><Check aria-hidden className="size-4 text-ok-solid" /> Nothing found</span>}
        </div>
      );
    },
  }),
  column.accessor("createdAt", { header: "Received", cell: (c) => <span className="text-sm text-muted">{when(c.getValue())}</span> }),
];
/** Phones stack each claim: patient, then suggestion and amount, then anything to watch out for. */
const cellLayout: Record<string, string> = { patientName: "max-md:w-full max-md:pr-10 max-md:pb-1",
  decision: "max-md:py-1",
  payable: "max-md:ml-auto max-md:py-1 max-md:text-right",
  fraudCount: "max-md:w-full max-md:pt-1 max-md:has-[[data-clear]]:hidden",
  createdAt: "max-xl:hidden",
};

type Filter = keyof typeof queueFilters;
const filterLabels: Partial<Record<Filter, [string, (value: string) => string]>> = {
  decision: ["Suggestion", (v) => decisions[v as "approve"].label],
  fraud: ["Warnings", (v) => (v === "yes" ? "Has warnings" : "No warnings")],
  claimType: ["Type of care", (v) => claimTypeLabel(v as "daycare")],
  network: ["Network hospital", (v) => (v === "yes" ? "Yes" : v === "no" ? "No" : "Not known")],
  ruleVersion: ["Policy rules", versionLabel],
};
const filterKeys = Object.keys(filterLabels) as Filter[];

function Numbers() {
  const { data, error } = useQuery(metricsQuery);
  if (error || !data) return null;
  const items = [
    ["Usual time to decide", `${data.medianTurnaroundSeconds === null ? "no decisions yet" : duration(data.medianTurnaroundSeconds)} (before: ${duration(data.baselineSeconds)})`],
    ["Time to read a claim", duration(data.medianProcessingSeconds)],
    ["Claims with warnings", String(data.fraudClaims)],
    ["Cost to read a claim", inrExact(data.averageCostInr)],
  ];
  return (
    <dl className="mt-8 flex flex-wrap gap-x-8 gap-y-2 border-t border-line pt-4 text-sm">
      {items.map(([label, value]) => (
        <div key={label} className="flex gap-1.5">
          <dt className="text-muted">{label}:</dt>
          <dd className="font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function QueuePage() {
  const { view, ...filters } = route.useSearch();
  const navigate = route.useNavigate();
  const { data, error, isPending, refetch } = useQuery(claimsQuery({ ...filters }));
  const { data: metrics } = useQuery(metricsQuery);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [uploading, setUploading] = useState(false);
  const used = filterKeys.filter((key) => filters[key]).length;
  const [showFilters, setShowFilters] = useState(used > 0);

  const all = data?.claims;
  const shown = useMemo(() => (all ?? []).filter((c) => !view || viewOf(c) === view), [all, view]);
  const counts = useMemo(() => {
    const result = { check: 0, ready: 0, reading: 0, done: 0 };
    for (const claim of all ?? []) result[viewOf(claim)]++;
    return result;
  }, [all]);
  const table = useReactTable({
    data: shown,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const set = (patch: Partial<QueueSearch>) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const filtered = Boolean(view || filters.q || used);
  const pending = metrics?.pending;
  const heading = usePageHeading("Claims");

  return (
    <div id="queue" data-scroll-restoration-id="queue" className="h-full overflow-auto">
      <div className="mx-auto max-w-6xl px-4 pt-6 pb-10 max-sm:pt-2 max-sm:pb-28 sm:px-6">
        <div className="flex flex-wrap items-center gap-4">
          <div className="mr-auto">
            <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-balance max-sm:text-2xl">
              {pending === undefined ? "Claims" : pending === 0 ? "You're all caught up" : `${pending} ${pending === 1 ? "claim needs" : "claims need"} your decision`}
            </h1>
            <p className="mt-1 text-muted">Open a claim to see what we suggest and why.</p>
          </div>
          {/* Within thumb reach on a phone. */}
          <div className="max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-10 max-sm:border-t max-sm:border-line max-sm:bg-white max-sm:px-4 max-sm:py-3">
            <Button variant="primary" className="h-12 px-6 max-sm:w-full max-sm:text-lg" onClick={() => setUploading(true)}>
              <FilePlus2 aria-hidden className="size-5" /> Add a claim
            </Button>
          </div>
        </div>

        <div className="no-scrollbar mt-7 flex flex-wrap items-center gap-2 max-md:-mx-4 max-md:mt-5 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-4 max-md:py-1 sm:max-md:-mx-6 sm:max-md:px-6" role="group" aria-label="Show">
          <ViewButton active={!view} on="border-accent bg-accent-soft" label="All" count={all?.length} onClick={() => set({ view: undefined })} />
          {views.map((name) => {
            const { label, dot, on } = viewLabels[name];
            return <ViewButton key={name} active={view === name} on={on} dot={dot} label={label} count={all && counts[name]} onClick={() => set({ view: name })} />;
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-40">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" />
            <input
              type="search"
              aria-label="Search claims"
              value={filters.q ?? ""}
              placeholder="Search by patient, hospital or policy number"
              onChange={(e) => set({ q: e.target.value || undefined })}
              className={cn(inputClass, "w-full rounded-full pl-12 text-ellipsis placeholder:text-muted")}
            />
          </div>
          <Button variant="ghost" aria-expanded={showFilters} aria-controls="filters" onClick={() => setShowFilters(!showFilters)}>
            <SlidersHorizontal aria-hidden className="size-5" /> <span className="max-sm:sr-only">Filters</span>{used > 0 && ` (${used})`}
          </Button>
          {filtered && <Button variant="ghost" onClick={() => void navigate({ search: {}, replace: true })}>Clear all</Button>}
        </div>
        {showFilters && (
          <div id="filters" className="mt-3 grid grid-cols-2 gap-3 rounded-2xl bg-surface p-4 md:grid-cols-5">
            {/* Phones have no column headings to sort by. */}
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium md:hidden">
              Sort by
              <select
                value={sorting[0] ? `${sorting[0].id}:${sorting[0].desc}` : ""}
                onChange={(e) => {
                  const [id, desc] = e.target.value.split(":");
                  setSorting(id ? [{ id, desc: desc === "true" }] : []);
                }}
                className={`${inputClass} w-full truncate font-normal`}
              >
                <option value="">Newest</option>
                <option value="payable:true">Highest amount</option>
                <option value="fraudCount:true">Most warnings</option>
                <option value="patientName:false">Patient name</option>
              </select>
            </label>
            {filterKeys.map((key) => {
              const [label, option] = filterLabels[key]!;
              return (
                <label key={key} className="flex min-w-0 flex-col gap-1 text-sm font-medium">
                  {label}
                  <select value={filters[key] ?? ""} onChange={(e) => set({ [key]: e.target.value || undefined })} className={`${inputClass} w-full truncate font-normal`}>
                    <option value="">Any</option>
                    {queueFilters[key].map((value) => (
                      <option key={value} value={value}>{option(value)}</option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
        )}

        {error && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Notice tone="bad">We couldn't load the claims: {error.message}</Notice>
            <Button onClick={() => void refetch()}>Try again</Button>
          </div>
        )}
        <p className="sr-only" role="status">{all && `${shown.length} claims shown`}</p>

        {isPending ? (
          <Loading label="Loading claims" />
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-16 text-center">
            <Mark className="size-12" />
            <p className="text-lg">{filtered ? "No claims here." : "No claims yet. Add the first one to see how it works."}</p>
            {filtered ? (
              <Button onClick={() => void navigate({ search: {}, replace: true })}>Show all claims</Button>
            ) : (
              <Button variant="primary" onClick={() => setUploading(true)}>Add a claim</Button>
            )}
          </div>
        ) : (
          <table className="mt-5 w-full border-collapse text-left max-md:mt-3 max-md:block">
            <thead className="max-md:hidden">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id} className="border-b border-line">
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    const Arrow = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                    return (
                      <th
                        key={header.id}
                        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                        className={cn("px-3 py-1 text-sm font-medium text-muted", cellLayout[header.column.id])}
                      >
                        <button type="button" onClick={header.column.getToggleSortingHandler()} className="group inline-flex min-h-11 items-center gap-1.5 rounded-lg whitespace-nowrap hover:text-ink">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          <Arrow aria-hidden className={cn("size-4", !sorted && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100")} />
                        </button>
                      </th>
                    );
                  })}
                  <th><span className="sr-only">Open</span></th>
                </tr>
              ))}
            </thead>
            <tbody className="max-md:block">
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="group relative border-b border-line transition-colors duration-150 hover:bg-accent-soft active:bg-accent-soft max-md:flex max-md:flex-wrap max-md:items-center max-md:py-3">
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className={cn("px-3 py-4 max-md:px-1 max-md:py-0", cellLayout[cell.column.id])}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                  <td className="pr-3 text-right max-md:absolute max-md:top-4 max-md:right-0 max-md:pr-0">
                    {/* The patient name is the real link; this shows where to press. */}
                    <span aria-hidden className="inline-flex h-10 items-center gap-1 rounded-full border border-line bg-white pr-3 pl-4 max-lg:size-10 max-lg:justify-center max-lg:p-0 max-md:size-8 max-md:border-transparent font-semibold text-accent-strong transition-colors duration-150 group-hover:border-accent group-hover:bg-accent group-hover:text-white">
                      <span className="max-lg:hidden">{viewOf(row.original) === "done" || viewOf(row.original) === "reading" ? "Open" : "Review"}</span> <ChevronRight className="size-4" />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.claims.length < data.total && !filtered && <p className="mt-3 text-sm text-muted">Showing the newest {data.claims.length} of {data.total} claims. Search to find older ones.</p>}
        <Numbers />
      </div>
      {uploading && <UploadDialog onClose={() => setUploading(false)} />}
    </div>
  );
}

function ViewButton({ active, on, dot, label, count, onClick }: { active: boolean; on: string; dot?: string; label: string; count?: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn("inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 font-medium whitespace-nowrap transition-colors duration-150", active ? on : "border-line bg-white hover:bg-surface")}
    >
      {dot && <span aria-hidden className={cn("size-3 rounded-full", dot)} />}
      {label}
      {count !== undefined && <span className="font-semibold">{count}</span>}
    </button>
  );
}
