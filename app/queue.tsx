"use client";

/**
 * SOC Buddy home: Sumo's Insights with Sumo's own AI verdicts.
 *
 * Minimal layout: one headline number (what's awaiting review), one verdict
 * bar, then the queue. Colour is reserved for risk; everything else is grey.
 * Every number here comes from Sumo; SOC Buddy computes nothing.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { InsightRow, Verdict } from "@/lib/sumo";
import { AskButton, AssistantProvider, scopeOf, useAssistant } from "./assistant";
import { CHAT_OFFSET, ChatPanel } from "./chat";
import { Flyout } from "./flyout";
import { ago, isTyping, Logo, verdictLabel, VerdictText } from "./ui";
import { hasVerdict, triageStalled } from "@/lib/verdict";

const SHORTCUTS: [string, string][] = [
  ["j / k", "next / previous insight (also while one is open)"],
  ["Enter or o", "open the highlighted insight"],
  ["e", "expand or collapse Sumo's evidence"],
  ["c", "jump to the comment box"],
  ["Esc", "close the insight"],
  ["1 / 2 / 3", "Awaiting review / Reviewed / All"],
  ["r", "refresh from Sumo"],
  ["a", "ask SOC Buddy about the highlighted or open insight (opens the whole-queue chat when none is)"],
  ["A", "ask SOC Buddy about the whole queue"],
  ["?", "show or hide these shortcuts"],
];

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const rank = (s: string) => SEVERITY_RANK[s] ?? 0;

const SEVERITY_TEXT: Record<string, string> = {
  CRITICAL: "text-red-400",
  HIGH: "text-orange-300",
  MEDIUM: "text-amber-200",
  LOW: "text-zinc-300",
};

const VERDICTS = [
  { v: "MALICIOUS", bar: "bg-red-400", text: "text-red-400" },
  { v: "SUSPICIOUS", bar: "bg-orange-300", text: "text-orange-300" },
  { v: "BENIGN", bar: "bg-emerald-400", text: "text-emerald-400" },
  { v: "INCONCLUSIVE", bar: "bg-zinc-500", text: "text-zinc-300" },
] as const;

export type QueueRow = InsightRow & {
  verdict: Verdict | null;
  recommendedSeverity: string | null;
  /** Sumo didn't answer the triage lookup: the verdict is unknown, not "not triaged". */
  triageUnavailable?: boolean;
  commentCount: number;
  /** Sumo didn't answer the comments lookup: whether it's been reviewed is unknown. */
  commentsUnavailable?: boolean;
};
export type QueueData = { insights: QueueRow[]; modelCallsToday: number; hosted?: boolean };

const FILTERS = ["Awaiting review", "Reviewed", "All"] as const;
type Filter = (typeof FILTERS)[number];

const reviewed = (i: QueueRow) => i.commentCount > 0;
/** No comments, and we know that because Sumo answered. */
const awaitingReview = (i: QueueRow) => !i.commentsUnavailable && i.commentCount === 0;

const matches = (f: Filter, i: QueueRow) => f === "All" || (f === "Reviewed" ? reviewed(i) : awaitingReview(i));

/** Highest severity Sumo's AI recommends first (falling back to the Insight's own), then newest. Awaiting review before reviewed. */
const byQueueOrder = (a: QueueRow, b: QueueRow) =>
  Number(!awaitingReview(a)) - Number(!awaitingReview(b)) ||
  rank(b.recommendedSeverity ?? b.severity) - rank(a.recommendedSeverity ?? a.severity) ||
  b.created.localeCompare(a.created);

type Me = { analyst: string; roles: string[]; signedIn: boolean };

/** Signed-in user, their role, and Sign out (Auth0). On a laptop without Auth0 it shows the local analyst. */
function Who() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : null))
      .then(setMe)
      .catch(() => setMe(null));
  }, []);
  if (!me) return null;
  const role = me.roles.includes("responder") ? "responder" : me.roles.includes("analyst") ? "analyst" : "no role";
  return (
    <span className="flex items-center gap-2">
      <span className="text-zinc-300">{me.analyst}</span>
      <span
        title={role === "responder" ? "Can comment and run containment" : role === "analyst" ? "Can comment" : "Read only"}
        className={`rounded border px-1.5 py-0.5 text-[11px] ${role === "responder" ? "border-orange-300/40 text-orange-200" : "border-zinc-700 text-zinc-400"}`}
      >
        {role}
      </span>
      {me.signedIn && (
        // A plain link, not <Link>: logout is a full redirect through Auth0.
        <a href="/auth/logout" className="text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline">
          Sign out
        </a>
      )}
    </span>
  );
}

/**
 * One assistant for the whole page: the queue, the review flyout and the pop-up share it.
 *
 * `initial` is the queue the server streamed with the page (app/page.tsx), so the
 * table is in the first response instead of waiting for JS and a second request.
 * Null means the server couldn't load it (no session, Sumo error) and the browser
 * fetches /api/insights as before. `deferred` is the prerendered shell shown while
 * the server's queue streams in: it renders the frame and fetches nothing.
 */
export default function Home({ initial = null, deferred = false }: { initial?: QueueData | null; deferred?: boolean }) {
  return (
    <AssistantProvider>
      <Queue initial={initial} deferred={deferred} />
    </AssistantProvider>
  );
}

function Queue({ initial, deferred }: { initial: QueueData | null; deferred: boolean }) {
  const [data, setData] = useState<QueueData | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("Awaiting review");
  const [openId, setOpenId] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(() => (initial ? Date.now() : 0));
  const assistant = useAssistant();
  const chatOpen = assistant.open;
  // The assistant floats over the queue; the review flyout sits to its left when both are open.
  useEffect(() => {
    document.documentElement.style.setProperty("--chat-w", chatOpen ? `${CHAT_OFFSET}px` : "0px");
  }, [chatOpen]);

  const load = useCallback(() => {
    fetch("/api/insights")
      .then(async (r) => {
        // Session expired since the page loaded: back through sign-in. /auth/login is
        // Auth0's redirect in the proxy, not a Next page, so it needs a full navigation.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        if (r.status === 401) return void window.location.assign("/auth/login");
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setData(body);
        setError(null);
        setLoadedAt(Date.now());
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  // Fetch on mount only when the server didn't send the queue with the page.
  useEffect(() => {
    if (!deferred && !initial) load();
  }, [deferred, initial, load]);

  const insights = useMemo(() => data?.insights ?? [], [data]);
  // Highest severity Sumo's AI recommends first (falling back to the
  // Insight's own), then newest.
  const rows = useMemo(
    () =>
      insights.filter((i) => matches(filter, i)).toSorted(byQueueOrder),
    [insights, filter],
  );
  const openCount = insights.filter((i) => i.status !== "Closed").length;
  const awaiting = insights.filter(awaitingReview).length;
  const unavailable = insights.filter((i) => i.triageUnavailable || i.commentsUnavailable).length;
  const verdictCounts = VERDICTS.map((x) => ({ ...x, n: insights.filter((i) => i.verdict === x.v).length }));
  const triaged = verdictCounts.reduce((s, x) => s + x.n, 0);
  const open = insights.find((i) => i.id === openId) ?? null;

  // Keyboard triage. The highlighted row is `cursor`; with an Insight open,
  // j/k step straight to the next or previous one.
  const [cursor, setCursor] = useState(-1);
  const [showKeys, setShowKeys] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      // a: ask about the open or highlighted Insight (again: close); A: the whole queue.
      if (e.key.toLowerCase() === "a") {
        e.preventDefault();
        const wholeQueue = e.key === "A" || e.shiftKey;
        const target = wholeQueue ? null : (open ?? rows[cursor] ?? null);
        const scoped = assistant.active?.scope?.readableId ?? null;
        if (assistant.open && scoped === (target?.readableId ?? null)) assistant.close();
        else if (target) assistant.askAbout(scopeOf(target));
        else if (wholeQueue) assistant.askAbout(null);
        else assistant.toggle();
        return;
      }
      const step = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      if (step && rows.length) {
        e.preventDefault();
        const from = openId ? rows.findIndex((r) => r.id === openId) : cursor;
        const next = Math.min(rows.length - 1, Math.max(0, from + step));
        setCursor(next);
        if (openId) setOpenId(rows[next].id);
        document.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (openId) return; // the flyout handles its own keys
      if ((e.key === "Enter" || e.key === "o") && rows[cursor]) {
        e.preventDefault();
        setOpenId(rows[cursor].id);
      } else if (e.key === "1" || e.key === "2" || e.key === "3") {
        setFilter(FILTERS[Number(e.key) - 1]);
        setCursor(-1);
      } else if (e.key === "r") {
        load();
      } else if (e.key === "?") {
        setShowKeys((s) => !s);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, openId, open, cursor, load, assistant]);

  return (
    <div className="min-h-screen bg-zinc-950 text-sm text-zinc-100">
      <div className="mx-auto max-w-6xl px-6 md:px-8">
        <header className="flex items-center justify-between gap-4 py-5">
          <h1 className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight">
            <Logo />
            SOC Buddy
          </h1>
          <div className="flex items-center gap-4 text-xs text-zinc-400">
            <Who />
            {loadedAt > 0 && (
              // The server and the browser format this in their own timezones; the browser's wins.
              <span suppressHydrationWarning>Updated {new Date(loadedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
            )}
            <button
              onClick={() => setShowKeys((s) => !s)}
              aria-expanded={showKeys}
              aria-controls="shortcuts"
              title="Keyboard shortcuts (?)"
              className="inline-flex h-8 items-center rounded-md border border-zinc-800 px-2 font-mono text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"
            >
              ?
            </button>
            <button
              onClick={load}
              aria-label="Refresh"
              title="Refresh"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
            </button>
          </div>
        </header>

        {showKeys && (
          <section id="shortcuts" aria-label="Keyboard shortcuts" className="mt-4 rounded-md border border-zinc-800 px-4 py-3">
            <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
              {SHORTCUTS.map(([k, what]) => (
                <div key={k} className="flex gap-3">
                  <dt className="w-24 shrink-0 font-mono text-zinc-200">{k}</dt>
                  <dd className="text-zinc-400">{what}</dd>
                </div>
              ))}
            </dl>
            {data && !data.hosted && (
              <p className="mt-3 border-t border-zinc-900 pt-2 text-xs text-zinc-500">
                {data.modelCallsToday} model call{data.modelCallsToday === 1 ? "" : "s"} today (SOC Buddy summaries only)
              </p>
            )}
          </section>
        )}

        {error && (
          <div className="mt-6 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-red-200">
            Couldn&apos;t load Insights from Sumo: {error}
          </div>
        )}

        {data && unavailable > 0 && (
          <div role="status" className="mt-6 flex items-center justify-between gap-4 rounded-md border border-amber-400/30 bg-amber-400/5 px-4 py-2.5 text-xs text-amber-200">
            <span>
              Sumo didn&apos;t answer for {unavailable} of {insights.length} Insights, so their verdict or review state is unknown.
            </span>
            <button onClick={load} className="shrink-0 rounded border border-amber-400/40 px-2 py-1 hover:border-amber-300">
              Retry
            </button>
          </div>
        )}

        <section className="pb-7 pt-8">
          <div>
            <div className="text-xs text-zinc-400">Awaiting review</div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-4xl font-semibold leading-none tracking-tight tabular-nums">{data ? awaiting : "–"}</span>
              {data && <span className="text-zinc-400">of {openCount} open insights</span>}
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-x-6 border-b border-zinc-900">
        <nav aria-label="Filter insights" className="flex gap-6">
          {FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => {
                setFilter(f);
                setCursor(-1);
              }}
              aria-current={filter === f ? "page" : undefined}
              className={`-mb-px min-h-11 border-b-2 text-[13px] ${filter === f ? "border-zinc-100 text-zinc-100" : "border-transparent text-zinc-400 hover:text-zinc-200"}`}
            >
              {f}
              <span className="ml-1.5 text-zinc-500 tabular-nums">{data ? insights.filter((i) => matches(f, i)).length : ""}</span>
            </button>
          ))}
        </nav>
        {data && triaged > 0 && (
          <div className="flex items-center gap-2 py-2 text-xs text-zinc-400">
            {/* One small square per Insight, coloured by Sumo's verdict: calmer than a full-width bar. */}
            <span className="flex gap-[3px]" aria-hidden="true">
              {verdictCounts.flatMap((x) =>
                Array.from({ length: x.n }, (_, k) => <span key={`${x.v}${k}`} className={`h-2 w-2 rounded-[2px] ${x.bar}`} />),
              )}
            </span>
            <span>
              {verdictCounts
                .filter((x) => x.n > 0)
                .map((x) => `${x.n} ${verdictLabel(x.v).toLowerCase()}`)
                .join(" · ")}
            </span>
          </div>
        )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="text-xs text-zinc-400">
              <tr>
                <th className="py-3 pr-4 font-normal">Insight</th>
                <th className="px-4 py-3 font-normal">Entity</th>
                <th className="px-4 py-3 font-normal">Severity</th>
                <th className="px-4 py-3 font-normal">Sumo AI verdict</th>
                <th className="py-3 pl-4 text-right font-normal">Age</th>
              </tr>
            </thead>
            <tbody>
              {!data && !error && (
                <tr>
                  <td colSpan={5} className="border-t border-zinc-900 py-10 text-center text-zinc-500">
                    Loading from Sumo…
                  </td>
                </tr>
              )}
              {rows.map((i, n) => {
                const sev = i.recommendedSeverity ?? i.severity;
                const awaiting = awaitingReview(i);
                return (
                  <tr
                    key={i.id}
                    data-row={n}
                    onClick={() => {
                      setCursor(n);
                      setOpenId(i.id);
                    }}
                    className={`group cursor-pointer border-t border-zinc-900 hover:bg-zinc-900/50 ${openId === i.id || cursor === n ? "bg-zinc-900/50" : ""} ${cursor === n ? "shadow-[inset_2px_0_0_#38bdf8]" : ""}`}
                  >
                    <td className="py-4 pr-4">
                      <div className="flex items-center gap-2.5 pr-2">
                        <span
                          aria-hidden
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${awaiting ? "bg-sky-400" : "bg-zinc-700"}`}
                        />
                        <div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenId(i.id);
                            }}
                            className="text-left text-zinc-100 hover:underline"
                          >
                            {i.name}
                          </button>
                          <div className="mt-0.5 font-mono text-[11px] text-zinc-400">
                            {i.readableId} ·{" "}
                            {i.commentsUnavailable
                              ? "comments unavailable"
                              : awaiting
                                ? "awaiting review"
                                : `${i.commentCount} comment${i.commentCount === 1 ? "" : "s"}`}
                          </div>
                        </div>
                        {/* Shown on hover, keyboard focus, or when the row is highlighted; beside the name so the assistant pop-up never covers it. */}
                        <AskButton
                          row={i}
                          compact
                          className={`ml-auto shrink-0 ${cursor === n ? "opacity-100" : "opacity-0"} group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100`}
                        />
                      </div>
                    </td>
                    <td className="px-4 py-4 font-mono text-[13px] text-zinc-300">{i.entity.value}</td>
                    <td className="whitespace-nowrap px-4 py-4 text-xs">
                      <span className={`font-semibold tracking-wide ${SEVERITY_TEXT[sev] ?? "text-zinc-300"}`}>{sev}</span>
                      {i.recommendedSeverity && i.recommendedSeverity !== i.severity && (
                        <span className="ml-1.5 text-zinc-400" title="Sumo's original severity; Sumo AI recommends the higher one">
                          from {i.severity.toLowerCase()}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4">
                      {i.triageUnavailable ? (
                        <span className="text-amber-300" title="Sumo didn't answer the triage lookup. Retry, or open the Insight.">
                          Triage unavailable
                        </span>
                      ) : triageStalled(i.verdict, i.created, loadedAt) ? (
                        <VerdictText v={i.verdict} created={i.created} />
                      ) : (
                        <span className={i.verdict ? "text-zinc-100" : "text-zinc-500"}>{verdictLabel(i.verdict)}</span>
                      )}
                      {i.confidence !== null && hasVerdict(i.verdict) && (
                        <span className="ml-1.5 text-zinc-400 tabular-nums">{Math.round(i.confidence * 100)}%</span>
                      )}
                    </td>
                    <td className="py-4 pl-4 text-right text-zinc-400 tabular-nums">{ago(i.created, loadedAt)}</td>
                  </tr>
                );
              })}
              {data && rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="border-t border-zinc-900 py-10 text-center text-zinc-500">
                    {filter === "Awaiting review" ? "Nothing awaiting review." : "No insights match this filter."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {data && rows.length > 0 && (
          <p className="flex flex-wrap justify-center gap-x-5 gap-y-1 py-7 text-xs text-zinc-400">
            <span>
              <kbd className="font-mono text-zinc-200">j k</kbd> move
            </span>
            <span>
              <kbd className="font-mono text-zinc-200">Enter</kbd> open
            </span>
            <span>
              <kbd className="font-mono text-zinc-200">a</kbd> ask SOC Buddy
            </span>
            <span>
              <kbd className="font-mono text-zinc-200">?</kbd> all shortcuts
            </span>
          </p>
        )}
      </div>

      {open && (
        <Flyout
          key={open.id}
          row={open}
          onClose={() => {
            setOpenId(null);
            load(); // pick up comment counts once Sumo's list has caught up
          }}
          onChanged={load}
        />
      )}

      <ChatPanel reviewing={open ? scopeOf(open) : null} />
    </div>
  );
}
