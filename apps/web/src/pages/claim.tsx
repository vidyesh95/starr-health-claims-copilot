import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { ActionBar } from "../claim/actions.tsx";
import { Adjudication, Bill, type OpenSource } from "../claim/adjudication.tsx";
import { Audit } from "../claim/audit.tsx";
import { Chat, type ChatEntry } from "../claim/chat.tsx";
import { Fraud } from "../claim/fraud.tsx";
import { resolveSource } from "../claim/sources.ts";
import { Viewer } from "../claim/viewer.tsx";
import { Button, cn, Loading, Notice, Progress } from "../components/ui.tsx";
import { claimQuery } from "../lib/api.ts";
import { claimTypeLabel, humanise, networkLabel, stepLabel, versionLabel } from "../lib/format.ts";
import { type ClaimSearch, type Tab, tabs } from "../lib/search.ts";

const route = getRouteApi("/claims/$claimId");
const tabLabels: Record<Tab, string> = { adjudication: "Result", bill: "Bill items", fraud: "Warnings", chat: "Ask", audit: "History" };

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
        <Notice tone="bad">We couldn't load this claim: {error?.message}</Notice>
        <Button onClick={() => void refetch()}>Try again</Button> <Link to="/" className="text-accent-strong underline">Back to all claims</Link>
      </div>
    );
  }

  const { claim, pages, adjudication } = detail;
  const set = (patch: ClaimSearch) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const tab = search.tab ?? "adjudication";
  const current =
    pages.find((p) => p.fileId === search.file && p.pageNumber === (search.page ?? 1)) ?? pages[0];
  const openSource: OpenSource = (key, source) => {
    set({ hl: key, file: source.fileId, page: source.pageNumber });
    // On small screens the papers sit below the result.
    if (window.matchMedia("(max-width: 1023px)").matches) document.getElementById("papers")?.scrollIntoView({ block: "start" });
  };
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
      <div className="flex items-center gap-4 px-4 pt-1 pb-4 sm:px-6">
        <Link to="/" aria-label="Back to all claims" className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-line pr-5 pl-4 font-semibold text-accent-strong transition-colors duration-150 hover:border-accent hover:bg-accent-soft">
          <ArrowLeft aria-hidden className="size-5" /> <span className="max-sm:hidden">All claims</span>
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{claim.patientName ?? "New claim"}</h1>
          <p className="text-sm text-muted">
            {[
              claim.hospitalName,
              claim.claimType && claimTypeLabel(claim.claimType),
              claim.status === "ready" && networkLabel(claim.network),
              `Policy ${claim.policyNumber}${detail.plan ? ` (${humanise(detail.plan)})` : ""}`,
              claim.ruleVersion && versionLabel(claim.ruleVersion),
              `Claim ${claim.externalId}`,
            ].filter(Boolean).join("  ·  ")}
          </p>
        </div>
      </div>
      {error && <Notice tone="warn">Live updates are failing: {error.message}</Notice>}
      {claim.status !== "ready" && (
        <div className="space-y-3 px-4 pb-5 sm:px-6" aria-live="polite">
          {claim.status === "failed" ? (
            <Notice tone="bad">We could not read this claim: {claim.error ?? "no reason recorded"}</Notice>
          ) : (
            <>
              <p className="text-lg">{stepLabel(claim.progressStep)}</p>
              <Progress value={claim.progressPercent} label="Reading progress" />
            </>
          )}
        </div>
      )}

      <div className="flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row">
        <section aria-label="Claim" className="flex min-h-0 min-w-0 flex-col lg:w-1/2">
          <div role="tablist" aria-label="Claim sections" onKeyDown={onTabKey} className="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-2 pt-1 sm:px-4">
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
                className={cn("inline-flex min-h-12 items-center gap-2 border-b-3 px-3 font-semibold whitespace-nowrap transition-colors duration-150", tab === name ? "border-accent text-accent-strong" : "border-transparent text-muted hover:text-ink")}
              >
                {tabLabels[name]}
                {name === "fraud" && flags > 0 && <span className="inline-flex size-6 items-center justify-center rounded-full bg-bad text-sm text-white">{flags}</span>}
              </button>
            ))}
          </div>
          <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 lg:overflow-auto">
            {tab === "adjudication" && <Adjudication detail={detail} active={search.hl} onOpen={openSource} onWarnings={() => set({ tab: "fraud" })} />}
            {tab === "bill" && <Bill detail={detail} active={search.hl} onOpen={openSource} />}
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
        <section id="papers" aria-label="Papers" className="h-[80dvh] min-w-0 border-line max-lg:border-t lg:h-auto lg:w-1/2 lg:border-l">
          <Viewer
            pages={pages}
            current={current}
            source={resolveSource(detail, search.hl)}
            onSelect={(page) => set({ file: page.fileId, page: page.pageNumber, hl: undefined })}
          />
        </section>
      </div>
      <ActionBar detail={detail} onPushed={() => set({ tab: "audit" })} />
    </div>
  );
}
