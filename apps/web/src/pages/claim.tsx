import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft, Files } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { ActionBar } from "../claim/actions.tsx";
import { Adjudication, Bill, type OpenSource } from "../claim/adjudication.tsx";
import { Audit } from "../claim/audit.tsx";
import { Chat, type ChatEntry } from "../claim/chat.tsx";
import { Fraud } from "../claim/fraud.tsx";
import { resolveSource } from "../claim/sources.ts";
import { Viewer } from "../claim/viewer.tsx";
import { Button, cn, Loading, Notice, Progress } from "../components/ui.tsx";
import { claimQuery } from "../lib/api.ts";
import { usePageHeading } from "../lib/heading.ts";
import { claimTypeLabel, humanise, networkLabel, stepLabel, versionLabel } from "../lib/format.ts";
import { useIsPhone } from "../lib/layout.ts";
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
  const phone = useIsPhone();
  const papersOpen = phone && search.papers === true;
  const openedHere = useRef(false);
  const back = useRef<HTMLButtonElement>(null);
  // Safari does not focus a button when it is pressed, so remember the last one here.
  const opener = useRef<HTMLElement>(null);
  const section = useRef<HTMLElement>(null);
  const heading = usePageHeading(detail && (detail.claim.patientName ?? "New claim"));
  useEffect(() => {
    if (papersOpen) back.current?.focus({ preventScroll: true });
    else opener.current?.focus({ preventScroll: true });
  }, [papersOpen]);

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
  const set = (patch: ClaimSearch) => void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true, resetScroll: false });
  const tab = search.tab ?? "adjudication";
  const current =
    pages.find((p) => p.fileId === search.file && p.pageNumber === (search.page ?? 1)) ?? pages[0];
  /** On a phone the papers open over the claim as a new history entry, so the phone's back gesture closes them. */
  const showPapers = (patch: ClaimSearch = {}) => {
    if (!phone) return set(patch);
    openedHere.current = true;
    void navigate({ search: (prev) => ({ ...prev, ...patch, papers: true }), resetScroll: false });
  };
  const closePapers = () => {
    if (openedHere.current) window.history.back();
    else set({ papers: undefined });
    openedHere.current = false;
  };
  const openSource: OpenSource = (key, source) => showPapers({ hl: key, file: source.fileId, page: source.pageNumber });
  const openTab = (name: Tab) => {
    set({ tab: name });
    // Start the new section at its top, not where the last one was scrolled to.
    if (section.current && section.current.getBoundingClientRect().top < 0) section.current.scrollIntoView({ block: "start" });
  };
  const flags = adjudication?.fraudSignals.length ?? 0;

  const onTabKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!;
    openTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  const facts = [
    `Policy ${claim.policyNumber}${detail.plan ? ` (${humanise(detail.plan)})` : ""}`,
    claim.ruleVersion && versionLabel(claim.ruleVersion),
    `Claim ${claim.externalId}`,
  ].filter(Boolean).join("  ·  ");

  return (
    <div
      onClickCapture={(event) => {
        if (!papersOpen) opener.current = (event.target as Element).closest("button");
      }}
      className="flex flex-col pane:h-full phone:min-h-[calc(100dvh-4rem)]">
      <div inert={papersOpen} className="flex items-center gap-4 px-4 pt-1 pb-4 max-sm:flex-wrap max-sm:gap-3 max-sm:pb-2 sm:px-6">
        <Link to="/" aria-label="Back to all claims" className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-line pr-5 pl-4 max-sm:size-11 max-sm:justify-center max-sm:p-0 font-semibold text-accent-strong transition-colors duration-150 hover:border-accent hover:bg-accent-soft">
          <ArrowLeft aria-hidden className="size-5" /> <span className="max-sm:hidden">All claims</span>
        </Link>
        <div className="min-w-0 flex-1 max-sm:basis-36">
          <h1 ref={heading} tabIndex={-1} className="text-2xl break-words max-sm:text-xl font-semibold tracking-tight">{claim.patientName ?? "New claim"}</h1>
          <p className="text-sm text-muted">
            {[
              claim.hospitalName,
              claim.claimType && claimTypeLabel(claim.claimType),
            ].filter(Boolean).join("  ·  ")}
            <span className="phone:hidden">{claim.status === "ready" && `  ·  ${networkLabel(claim.network)}`}{"  ·  "}{facts}</span>
          </p>
        </div>
        {pages.length > 0 && (
          <Button className="px-4 pane:hidden" onClick={() => showPapers()}>
            <Files aria-hidden className="size-5" /> Papers
          </Button>
        )}
      </div>
      {error && <Notice tone="warn">Live updates are failing: {error.message}</Notice>}
      {claim.status !== "ready" && (
        <div className="space-y-3 px-4 pb-5 max-sm:pt-3 sm:px-6" aria-live="polite">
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

      <div className="flex flex-1 flex-col pane:min-h-0 pane:flex-row">
        <section ref={section} aria-label="Claim" inert={papersOpen} className="@container flex min-h-0 min-w-0 flex-col pane:w-1/2">
          <div role="tablist" aria-label="Claim sections" onKeyDown={onTabKey} className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-white px-2 pt-1 @max-lg:gap-0 @lg:px-4 phone:sticky phone:top-0 phone:z-10">
            {tabs.map((name) => (
              <button
                key={name}
                id={`tab-${name}`}
                type="button"
                role="tab"
                aria-selected={tab === name}
                aria-controls="tabpanel"
                tabIndex={tab === name ? 0 : -1}
                onClick={() => openTab(name)}
                className={cn("inline-flex min-h-12 items-center gap-2 border-b-3 px-3 @max-lg:flex-1 @max-lg:justify-center @max-lg:gap-1.5 @max-lg:px-2 font-semibold whitespace-nowrap transition-colors duration-150", tab === name ? "border-accent text-accent-strong" : "border-transparent text-muted hover:text-ink")}
              >
                {name === "bill" ? <span>Bill<span className="@max-lg:sr-only"> items</span></span> : tabLabels[name]}
                {name === "fraud" && flags > 0 && <span className="inline-flex size-6 items-center justify-center rounded-full bg-bad text-sm text-white">{flags}</span>}
              </button>
            ))}
          </div>
          <div key={tab} id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="min-h-0 flex-1 pane:overflow-auto">
            {tab === "adjudication" && <Adjudication detail={detail} active={search.hl} onOpen={openSource} onWarnings={() => openTab("fraud")} />}
            {tab === "adjudication" && <p className="px-4 pb-6 text-sm text-muted pane:hidden">{facts}</p>}
            {tab === "bill" && <Bill detail={detail} active={search.hl} onOpen={openSource} />}
            {tab === "fraud" && <Fraud detail={detail} active={search.hl} onOpen={openSource} />}
            {tab === "chat" && (
              <Chat
                detail={detail}
                history={chat}
                onAnswer={(entry) => setChat((all) => [...all, entry])}
                onPage={(file, page) => showPapers({ file, page, hl: undefined })}
              />
            )}
            {tab === "audit" && <Audit detail={detail} />}
          </div>
        </section>
        <section
          aria-label="Papers"
          className={cn("min-w-0 border-line pane:w-1/2 pane:border-l", papersOpen ? "fixed inset-0 z-30 flex flex-col bg-white sheet-in" : "phone:hidden")}
        >
          {papersOpen && (
            <div className="flex shrink-0 items-center gap-3 border-b border-line px-2 py-2">
              <button ref={back} type="button" onClick={closePapers} className="inline-flex h-11 items-center gap-2 rounded-full px-3 font-semibold text-accent-strong">
                <ArrowLeft aria-hidden className="size-5" /> Back to the claim
              </button>
              <span className="ml-auto truncate pr-3 text-muted">{claim.patientName}</span>
            </div>
          )}
          <div className={papersOpen ? "min-h-0 flex-1" : "h-full"}>
          <Viewer
            pages={pages}
            current={current}
            source={resolveSource(detail, search.hl)}
            onSelect={(page) => set({ file: page.fileId, page: page.pageNumber, hl: undefined })}
          />
          </div>
        </section>
      </div>
      <div inert={papersOpen} className="contents"><ActionBar detail={detail} onPushed={() => set({ tab: "audit" })} /></div>
    </div>
  );
}
