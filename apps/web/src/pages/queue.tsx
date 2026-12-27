import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  createColumnHelper, flexRender, getCoreRowModel, getSortedRowModel, type SortingState, useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ShieldAlert, Upload } from "lucide-react";
import { useState } from "react";
import { Badge, Button, DecisionBadge, inputClass, Loading, Notice, StatusBadge } from "../components/ui.tsx";
import { claimsQuery, type ClaimSummary, metricsQuery } from "../lib/api.ts";
import { claimTypeLabel, duration, humanise, inr, inrExact, networkLabel, versionLabel, when } from "../lib/format.ts";
import { type QueueSearch, queueFilters } from "../lib/search.ts";
import { UploadDialog } from "./upload.tsx";

const route = getRouteApi("/");
const column = createColumnHelper<ClaimSummary>();

const columns = [
  column.accessor("externalId", {
    header: "Claim",
    cell: (c) => (
      <Link to="/claims/$claimId" params={{ claimId: c.row.original.id }} className="font-medium text-accent underline-offset-2 hover:underline">
        {c.getValue()}
      </Link>
    ),
  }),
  column.accessor("patientName", {
    header: "Patient / hospital",
    cell: (c) => (
      <div className="max-w-56">
        <div className="truncate">{c.getValue() ?? "-"}</div>
        <div className="truncate text-xs text-muted">{c.row.original.hospitalName ?? c.row.original.policyNumber}</div>
      </div>
    ),
  }),
  column.accessor("status", {
    header: "Status",
    cell: (c) => <StatusBadge status={c.getValue()} percent={c.row.original.progressPercent} />,
  }),
  column.accessor((r) => r.officerDecision ?? r.systemDecision, {
    id: "decision",
    header: "Decision",
    cell: (c) => (
      <div className="flex items-center gap-1">
        <DecisionBadge decision={c.getValue()} />
        {c.getValue() && <span className="text-xs text-muted">{c.row.original.officerDecision ? "officer" : "system"}</span>}
      </div>
    ),
  }),
  column.accessor("claimType", { header: "Type", cell: (c) => claimTypeLabel(c.getValue()) }),
  column.accessor("network", {
    header: "Network",
    cell: (c) => <Badge tone={c.getValue() === null ? "warn" : "plain"}>{networkLabel(c.getValue())}</Badge>,
  }),
  column.accessor("ruleVersion", { header: "Rules", cell: (c) => versionLabel(c.getValue()) }),
  column.accessor("fraudCount", {
    header: "Fraud",
    cell: (c) =>
      c.getValue() > 0 ? (
        <Badge tone="bad" icon={<ShieldAlert aria-hidden className="size-3" />}>{c.getValue()} flag{c.getValue() > 1 ? "s" : ""}</Badge>
      ) : (
        <span className="text-muted">None</span>
      ),
  }),
  column.accessor("totalBilled", { header: "Billed", meta: "right", cell: (c) => inr(c.getValue()) }),
  column.accessor((r) => r.officerPayable ?? r.payableAmount, { id: "payable", header: "Payable", meta: "right", cell: (c) => inr(c.getValue()) }),
  column.accessor("createdAt", { header: "Received", cell: (c) => <span className="whitespace-nowrap text-muted">{when(c.getValue())}</span> }),
];

const filterLabels: Record<keyof typeof queueFilters, [string, (value: string) => string]> = {
  status: ["Status", humanise],
  decision: ["Decision", humanise],
  claimType: ["Claim type", (v) => claimTypeLabel(v as "daycare")],
  network: ["Network", (v) => (v === "yes" ? "Network" : v === "no" ? "Non-network" : "Unknown")],
  ruleVersion: ["Rules", versionLabel],
  fraud: ["Fraud flags", (v) => (v === "yes" ? "Flagged" : "None")],
};

function Metrics() {
  const { data, error } = useQuery(metricsQuery);
  if (error) return <Notice tone="bad">Metrics unavailable: {error.message}</Notice>;
  const turnaround = data?.medianTurnaroundSeconds ?? null;
  const items = [
    {
      label: "Median received to decision",
      value: duration(turnaround),
      note: data && `Baseline ${duration(data.baselineSeconds)}${data.decided ? `, ${data.decided} decided` : ", none decided yet"}`,
    },
    { label: "Awaiting decision", value: data?.pending ?? "-", note: data && `Median processing ${duration(data.medianProcessingSeconds)}` },
    { label: "Claims with fraud flags", value: data?.fraudClaims ?? "-", note: "All claims" },
    { label: "Model cost per claim", value: inrExact(data?.averageCostInr), note: "Average of recorded model calls" },
  ];
  return (
    <dl className="grid grid-cols-2 border-y border-line bg-surface lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="border-line px-4 py-2 lg:border-r">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd className="text-lg font-semibold">{item.value}</dd>
          <dd className="text-xs text-muted">{item.note}</dd>
        </div>
      ))}
    </dl>
  );
}

export function QueuePage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { data, error, isPending, refetch } = useQuery(claimsQuery({ ...search }));
  const [sorting, setSorting] = useState<SortingState>([]);
  const [uploading, setUploading] = useState(false);
  const table = useReactTable({
    data: data?.claims ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const set = (patch: Partial<QueueSearch>) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const filtered = Object.values(search).some(Boolean);

  return (
    <div className="flex h-full flex-col">
      <h1 className="sr-only">Claim queue</h1>
      <Metrics />
      <div className="flex flex-wrap items-end gap-2 px-4 py-2">
        <label className="flex flex-col text-xs text-muted">
          Search
          <input
            type="search"
            value={search.q ?? ""}
            placeholder="Claim, policy, patient"
            onChange={(e) => set({ q: e.target.value || undefined })}
            className={`${inputClass} w-52 text-ink`}
          />
        </label>
        {(Object.keys(queueFilters) as (keyof typeof queueFilters)[]).map((key) => {
          const [label, option] = filterLabels[key];
          return (
            <label key={key} className="flex flex-col text-xs text-muted">
              {label}
              <select value={search[key] ?? ""} onChange={(e) => set({ [key]: e.target.value || undefined })} className={`${inputClass} text-ink`}>
                <option value="">All</option>
                {queueFilters[key].map((value) => (
                  <option key={value} value={value}>{option(value)}</option>
                ))}
              </select>
            </label>
          );
        })}
        {filtered && <Button variant="ghost" onClick={() => void navigate({ search: {}, replace: true })}>Clear filters</Button>}
        <span className="ml-auto self-center text-muted" role="status">
          {data && `${data.claims.length} of ${data.total} claims`}
        </span>
        <Button variant="primary" onClick={() => setUploading(true)}>
          <Upload aria-hidden className="size-4" /> Upload claim
        </Button>
      </div>
      {error && (
        <div className="px-4 pb-2">
          <Notice tone="bad">Could not load claims: {error.message} <Button onClick={() => void refetch()}>Retry</Button></Notice>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto" tabIndex={0} role="region" aria-label="Claims table">
        {isPending ? (
          <Loading label="Loading claims" />
        ) : data?.claims.length === 0 ? (
          <p className="p-8 text-center text-muted">{filtered ? "No claims match these filters." : "No claims yet. Upload one to start."}</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-white shadow-[0_1px_0_var(--color-line)]">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const sorted = header.column.getIsSorted();
                    return (
                      <th
                        key={header.id}
                        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                        className={`px-2 py-1.5 text-xs font-semibold text-muted first:pl-4 ${header.column.columnDef.meta === "right" ? "text-right" : ""}`}
                      >
                        <button type="button" onClick={header.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 whitespace-nowrap">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === "asc" && <ArrowUp aria-hidden className="size-3" />}
                          {sorted === "desc" && <ArrowDown aria-hidden className="size-3" />}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="border-b border-line hover:bg-surface">
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className={`px-2 py-1.5 first:pl-4 ${cell.column.columnDef.meta === "right" ? "text-right whitespace-nowrap" : ""}`}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {uploading && <UploadDialog onClose={() => setUploading(false)} />}
    </div>
  );
}
