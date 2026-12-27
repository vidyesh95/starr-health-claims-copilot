import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { ActionBar } from "../claim/actions.tsx";
import { Adjudication, type OpenSource } from "../claim/adjudication.tsx";
import { Audit } from "../claim/audit.tsx";
import { Chat, type ChatEntry } from "../claim/chat.tsx";
import { Fraud } from "../claim/fraud.tsx";
import { resolveSource } from "../claim/sources.ts";
import { Viewer } from "../claim/viewer.tsx";
import { Badge, Button, cn, Loading, Notice, Progress, StatusBadge } from "../components/ui.tsx";
import { claimQuery } from "../lib/api.ts";
import { claimTypeLabel, humanise, networkLabel, versionLabel } from "../lib/format.ts";
import { type ClaimSearch, type Tab, tabs } from "../lib/search.ts";

const route = getRouteApi("/claims/$claimId");
const tabLabels: Record<Tab, string> = { adjudication: "Adjudication", fraud: "Fraud", chat: "Chat", audit: "Audit & core" };

export function ClaimPage() {
  const { claimId } = route.useParams();
  // Keyed, so chat history and viewer state never carry over to another claim.
  return <ClaimView key={claimId} claimId={claimId} />;
}

function ClaimView({ claimId }: { claimId: string }) {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const { data: detail, error, isPending, refetch } = useQuery(claimQuery(claimId));
  const [chat, setChat] = useState<ChatEntry[]>([]);

  if (isPending) return <Loading label="Loading claim" />;
  if (!detail) {
    return (
      <div className="space-y-2 p-8">
        <Notice tone="bad">Could not load this claim: {error?.message}</Notice>
        <Button onClick={() => void refetch()}>Retry</Button> <Link to="/" className="text-accent underline">Back to the queue</Link>
      </div>
    );
  }

  const { claim, pages, adjudication } = detail;
  const set = (patch: ClaimSearch) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const tab = search.tab ?? "adjudication";
  const current =
    pages.find((p) => p.fileId === search.file && p.pageNumber === (search.page ?? 1)) ?? pages[0];
  const openSource: OpenSource = (key, source) => set({ hl: key, file: source.fileId, page: source.pageNumber });
  const flags = adjudication?.fraudSignals.length ?? 0;

  const onTabKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!;
    set({ tab: next });
    document.getElementById(`tab-${next}`)?.focus();
  };

  return (
    <div className="flex flex-col lg:h-full">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1.5">
        <Link to="/" className="inline-flex items-center gap-1 text-accent">
          <ArrowLeft aria-hidden className="size-4" /> Queue
        </Link>
        <h1 className="font-semibold">{claim.externalId}</h1>
        <span>{claim.patientName ?? "Patient not yet read"}</span>
        <span className="text-muted">{claim.hospitalName}</span>
        <span className="text-muted">Policy {claim.policyNumber}{detail.plan && `, ${humanise(detail.plan)}`}</span>
        <StatusBadge status={claim.status} percent={claim.progressPercent} />
        {claim.claimType && <Badge tone="info">{claimTypeLabel(claim.claimType)}</Badge>}
        <Badge tone={claim.network === null ? "warn" : "plain"}>{networkLabel(claim.network)}</Badge>
        {claim.ruleVersion && <Badge>Rules {versionLabel(claim.ruleVersion)}</Badge>}
      </div>
      {error && <Notice tone="warn">Live updates are failing: {error.message}</Notice>}
      {claim.status !== "ready" && (
        <div className="space-y-1 px-3 py-2" aria-live="polite">
          {claim.status === "failed" ? (
            <Notice tone="bad">Processing failed: {claim.error ?? "no reason recorded"}</Notice>
          ) : (
            <>
              <p className="text-muted">{humanise(claim.progressStep)}</p>
              <Progress value={claim.progressPercent} label="Processing progress" />
            </>
          )}
        </div>
      )}

      <div className="flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row">
        <section aria-label="Documents" className="h-[70dvh] min-w-0 border-line lg:h-auto lg:w-[45%] lg:border-r">
          <Viewer
            pages={pages}
            current={current}
            source={resolveSource(detail, search.hl)}
            onSelect={(page) => set({ file: page.fileId, page: page.pageNumber, hl: undefined })}
          />
        </section>
        <section aria-label="Claim workspace" className="flex min-h-0 min-w-0 flex-col max-lg:border-t lg:w-[55%]">
          <div role="tablist" aria-label="Claim sections" onKeyDown={onTabKey} className="flex gap-1 overflow-x-auto border-b border-line px-2">
            {tabs.map((name) => (
              <button
                key={name}
                id={`tab-${name}`}
                type="button"
                role="tab"
                aria-selected={tab === name}
                aria-controls="tabpanel"
                tabIndex={tab === name ? 0 : -1}
                onClick={() => set({ tab: name })}
                className={cn("border-b-2 px-3 py-2 font-medium whitespace-nowrap", tab === name ? "border-accent text-accent-strong" : "border-transparent text-muted")}
              >
                {tabLabels[name]}
                {name === "fraud" && flags > 0 && <span className="ml-1.5"><Badge tone="bad">{flags}</Badge></span>}
              </button>
            ))}
          </div>
          <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 lg:overflow-auto">
            {tab === "adjudication" && <Adjudication detail={detail} active={search.hl} onOpen={openSource} />}
            {tab === "fraud" && <Fraud detail={detail} active={search.hl} onOpen={openSource} />}
            {tab === "chat" && (
              <Chat
                detail={detail}
                history={chat}
                onAnswer={(entry) => setChat((all) => [...all, entry])}
                onPage={(file, page) => set({ file, page, hl: undefined })}
              />
            )}
            {tab === "audit" && <Audit detail={detail} />}
          </div>
        </section>
      </div>
      <ActionBar detail={detail} onPushed={() => set({ tab: "audit" })} />
    </div>
  );
}
