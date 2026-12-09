"use client";

/**
 * Ask SOC Buddy: one pop-up in the bottom-right corner for the read-only
 * investigation agent, shared by the whole app (see assistant.tsx). The
 * browser only talks to /api/chat and sends at most an Insight ID with a
 * message; the app checks access and the agent loads the Insight itself.
 *
 * Tabs: the conversation, the history of threads (one per Insight asked
 * about, plus whole-queue threads), and the audit log.
 *
 * Keyboard: `a` (in the queue) asks about the highlighted or open Insight,
 * `A` about the whole queue; Enter sends, Shift+Enter adds a line, Esc leaves
 * the input.
 */
import { useChat } from "@ai-sdk/react";
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { scopeLabel, useAssistant, type InsightScope, type Thread } from "./assistant";
import { EntityTable, TimelineView, TriageCard, type ViewOutput } from "./chat-views";
import { ago, Decode, Logo } from "./ui";

export const CHAT_WIDTH = 400;
/** Space the pop-up takes from the right edge (width + margins), so the review flyout can sit beside it. */
export const CHAT_OFFSET = CHAT_WIDTH + 32;

type Status = { up: boolean; model: string | null };

/**
 * The corner launcher plus the pop-up. `reviewing`: the Insight whose review
 * flyout is open. Then the launcher asks about that Insight (scoped thread,
 * details prefilled); otherwise it opens or closes the panel.
 */
export function ChatPanel({ reviewing }: { reviewing: InsightScope | null }) {
  const { open, active, toggle, askAbout } = useAssistant();
  const launch = () => (reviewing && !open ? askAbout(reviewing) : toggle());
  return (
    <>
      {/* Mounted on first open, then kept while hidden so threads survive closing. */}
      {active && <Panel />}
      <button
        data-assistant-keep
        onClick={launch}
        aria-expanded={open}
        aria-label={open ? "Close Ask SOC Buddy" : reviewing ? `Ask about ${reviewing.readableId}` : "Ask SOC Buddy"}
        title={open ? "Close" : reviewing ? `Ask SOC Buddy about ${reviewing.readableId} (a)` : "Ask SOC Buddy (a)"}
        className={`fixed right-4 z-30 flex h-11 items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900 text-zinc-100 shadow-xl shadow-black/60 hover:border-zinc-500 ${open || reviewing ? "w-11 justify-center" : "pl-2 pr-4"} ${reviewing && !open ? "bottom-24" : "bottom-4"}`}
      >
        {/* With an Insight open it turns round and sits above the review's footer buttons. */}
        {open ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        ) : reviewing ? (
          <Logo size={28} />
        ) : (
          <>
            <Logo size={28} />
            <span className="text-[13px] font-medium">Ask SOC Buddy</span>
            <kbd className="font-mono text-[11px] text-zinc-500">a</kbd>
          </>
        )}
      </button>
    </>
  );
}

const IconButton = ({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) => (
  <button
    onClick={onClick}
    aria-label={label}
    title={label}
    className="flex h-8 w-8 items-center justify-center rounded text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
  >
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  </button>
);

function Panel() {
  const { open, active, close, newThread, threads } = useAssistant();
  const [analyst, setAnalyst] = useState<string | null>(null);
  const [tab, setTab] = useState<"chat" | "history" | "audit">("chat");
  const [status, setStatus] = useState<Status | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const [shownId, setShownId] = useState(active?.id);

  // A press anywhere outside the pop-up closes it. The thread and any answer
  // still streaming are kept; reopening shows them. The launcher and the "Ask"
  // buttons (data-assistant-keep) open or rescope it, so they don't count.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || panelRef.current?.contains(t) || t.closest("[data-assistant-keep]")) return;
      close();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, close]);

  // A new or different thread (e.g. "Ask about this Insight") shows the conversation.
  if (active?.id !== shownId) {
    setShownId(active?.id);
    setTab("chat");
  }

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, tab, active?.id]);

  // The session is issued silently for the local analyst; this only reads the name for the footer.
  useEffect(() => {
    if (!open || analyst) return;
    fetch("/api/session")
      .then((r) => r.json())
      .then((b: { analyst?: string }) => setAnalyst(b.analyst ?? null))
      .catch(() => {});
  }, [open, analyst]);

  // Backend health, while the panel is open.
  useEffect(() => {
    if (!open) return;
    const check = () =>
      fetch("/api/chat/status")
        .then((r) => r.json())
        .then(setStatus)
        .catch(() => setStatus({ up: false, model: null }));
    check();
    const t = setInterval(check, 10_000);
    return () => clearInterval(t);
  }, [open]);

  if (!active) return null;

  return (
    // A pop-up above the corner launcher. The review flyout shifts left of
    // it (--chat-w, set by the queue).
    <aside
      ref={panelRef}
      hidden={!open}
      aria-label="Ask SOC Buddy"
      className="fixed bottom-[4.5rem] right-4 z-30 flex flex-col overflow-hidden rounded-lg border border-zinc-700/70 bg-zinc-900 text-sm text-zinc-100 shadow-2xl shadow-black/70"
      style={{ width: CHAT_WIDTH, height: "min(640px, calc(100vh - 6rem))" }}
    >
      <header className="flex items-center gap-3 border-b border-zinc-800 px-4 py-3.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-700 bg-zinc-950">
          <Logo size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">SOC Buddy / Assistant</p>
          <h2 className="mt-0.5 truncate text-[15px] font-semibold tracking-tight">
            {active.scope ? `Ask about ${active.scope.readableId}.` : "Ask about the queue."}
          </h2>
        </div>
        <IconButton label="New conversation" onClick={newThread}>
          <path d="M3 12a9 9 0 1 0 2.64-6.36" />
          <path d="M3 3v6h6" />
        </IconButton>
        <IconButton label="Minimise" onClick={close}>
          <path d="m6 9 6 6 6-6" />
        </IconButton>
      </header>

      <nav aria-label="Assistant views" className="flex gap-4 border-b border-zinc-800 px-4">
        {(["chat", "history", "audit"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            aria-current={tab === t ? "page" : undefined}
            className={`-mb-px border-b py-2 font-mono text-[10px] uppercase tracking-[0.12em] ${tab === t ? "border-zinc-200 text-zinc-200" : "border-transparent text-zinc-500 hover:text-zinc-300"}`}
          >
            {t === "chat" ? "Conversation" : t === "history" ? `History ${threads.length}` : "Audit log"}
          </button>
        ))}
      </nav>

      {tab === "chat" ? (
        <Conversation key={active.id} thread={active} inputRef={inputRef} analyst={analyst} status={status} />
      ) : tab === "history" ? (
        <History onPick={() => setTab("chat")} />
      ) : (
        <AuditLog thread={active} />
      )}
    </aside>
  );
}

/** Small mono label above each message, as in the rest of SOC Buddy's section titles. */
const Eyebrow = ({ children }: { children: React.ReactNode }) => (
  <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">{children}</p>
);

export const Spinner = () => (
  <span aria-hidden className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-zinc-600 border-t-sky-300" />
);

/** The context chip: which Insight the conversation is about, with × to go back to the whole queue. */
function ScopeChip({ scope, onClear }: { scope: InsightScope; onClear: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-400/10 py-0.5 pl-2.5 pr-1 text-[11px] text-sky-100">
      <span className="truncate font-mono">{scopeLabel(scope)}</span>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Stop scoping to ${scope.readableId}`}
        title="Ask about the whole queue instead"
        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-sky-200 hover:bg-sky-400/20"
      >
        ×
      </button>
    </span>
  );
}

// ── Conversation ────────────────────────────────────────────────────────────

const QUEUE_STARTERS = [
  "What's the most urgent Insight right now?",
  "Which Insights look related?",
  "Why did severity change on the top Insight?",
];

const scopedStarters = (s: InsightScope) => [
  `Why is this ${s.severity.toLowerCase()}?`,
  "Build the attack timeline",
  "What should I do next?",
];

/** An error from /api/chat (JSON body) or from the stream (agentError). */
function readError(err: Error): { message: string; retryable: boolean } {
  try {
    const j = JSON.parse(err.message) as { error?: string; retryable?: boolean; agentError?: { message: string; retryable: boolean } };
    if (j.agentError) return j.agentError;
    if (j.error) return { message: j.error, retryable: j.retryable ?? true };
  } catch {
    // not JSON
  }
  if (/failed to fetch|network/i.test(err.message)) return { message: "Can't reach SOC Buddy. Check that the app is running.", retryable: true };
  return { message: err.message || "Something went wrong.", retryable: true };
}

function Conversation({
  thread,
  inputRef,
  analyst,
  status: agent,
}: {
  thread: Thread;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  analyst: string | null;
  status: Status | null;
}) {
  const { clearScope, setTitle } = useAssistant();
  const { messages, sendMessage, status, error, stop, regenerate, clearError } = useChat({ chat: thread.chat });
  const [input, setInput] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";
  const scope = thread.scope;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status, error]);

  // Only the Insight's ID goes with the message; the server loads the rest.
  const body = useCallback(() => ({ insightId: scope?.readableId ?? null }), [scope]);

  const send = useCallback(
    (text: string) => {
      const t = text.trim();
      if (!t || busy) return;
      if (error) clearError();
      setTitle(thread.id, t.slice(0, 80));
      void sendMessage({ text: t }, { body: body() });
      setInput("");
    },
    [busy, error, clearError, sendMessage, body, setTitle, thread.id],
  );

  const failure = error ? readError(error) : null;
  const starters = scope ? scopedStarters(scope) : QUEUE_STARTERS;

  return (
    <>
      <div ref={scroller} className="flex-1 space-y-5 overflow-y-auto px-5 py-5" aria-live="polite">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-zinc-400">
              {scope
                ? `Ask about ${scope.readableId}. SOC Buddy loads its signals, entities, timeline and summary for the assistant, so you don't need to paste anything.`
                : "Ask about the queue. The assistant reads Insights, signals and company context, and can draft summaries and handoff notes."}{" "}
              It can&apos;t change anything.
            </p>
            <div className="flex flex-col items-start gap-1.5">
              {starters.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="rounded-md border border-zinc-700/70 px-3 py-1.5 text-left text-xs text-zinc-300 hover:border-zinc-500 hover:bg-zinc-800/50 hover:text-zinc-100"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <Message key={m.id} m={m} />
        ))}
        {status === "submitted" && (
          <p className="flex items-center gap-2.5 text-xs text-zinc-400">
            <Spinner /> Thinking…
          </p>
        )}
        {failure && (
          <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            <p>{failure.message}</p>
            <div className="mt-2 flex gap-2">
              {failure.retryable && (
                <button onClick={() => (clearError(), void regenerate({ body: body() }))} className="rounded bg-red-200 px-2 py-0.5 font-medium text-zinc-900">
                  Retry
                </button>
              )}
              <button onClick={clearError} className="rounded border border-red-300/40 px-2 py-0.5">
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="border-t border-zinc-800 px-4 pb-3 pt-3"
      >
        {scope && (
          <div className="mb-2">
            <ScopeChip scope={scope} onClear={clearScope} />
          </div>
        )}
        <div className="flex items-stretch gap-2 rounded-md border border-zinc-700 bg-zinc-950 p-1.5 focus-within:border-sky-400/70">
          <label htmlFor="chat-input" className="sr-only">
            Ask SOC Buddy
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            value={input}
            rows={2}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(input);
              } else if (e.key === "Escape") {
                e.stopPropagation(); // don't also close the open Insight
                e.currentTarget.blur();
              }
            }}
            placeholder={scope ? `Ask about ${scope.readableId}…` : "Ask about an Insight, a user or a host…"}
            className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-zinc-100 placeholder:text-zinc-600 focus:outline-none"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => void stop()}
              aria-label="Stop"
              title="Stop"
              className="flex w-10 shrink-0 items-center justify-center self-end rounded bg-zinc-100 py-2.5 text-zinc-900 hover:bg-white"
            >
              <span aria-hidden className="h-3 w-3 rounded-[2px] bg-zinc-900" />
            </button>
          ) : (
            <button
              disabled={!input.trim()}
              aria-label="Send"
              title="Send (Enter)"
              className="flex w-10 shrink-0 items-center justify-center self-end rounded bg-zinc-100 py-2 text-zinc-900 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          )}
        </div>
        <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-[11px] text-zinc-500">
          <span
            aria-hidden
            className={`h-1.5 w-1.5 rounded-full ${agent === null ? "bg-zinc-600" : agent.up ? "bg-emerald-400" : "bg-red-400"}`}
          />
          {agent === null ? "Checking agent…" : agent.up ? `Read-only AI assistance · ${agent.model}` : "Agent offline"}
          {analyst && ` · ${analyst}`}
        </p>
      </form>
    </>
  );
}

// ── History ─────────────────────────────────────────────────────────────────

function History({ onPick }: { onPick: () => void }) {
  const { threads, active, select } = useAssistant();
  return (
    <ol className="flex-1 space-y-1.5 overflow-y-auto px-3 py-3">
      {threads.map((t) => (
        <li key={t.id}>
          <button
            onClick={() => {
              select(t.id);
              onPick();
            }}
            aria-current={t.id === active?.id ? "true" : undefined}
            className={`w-full rounded-md border px-3 py-2 text-left ${t.id === active?.id ? "border-zinc-600 bg-zinc-800/60" : "border-zinc-800 hover:border-zinc-600"}`}
          >
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
              <span className={t.scope ? "text-sky-200" : ""}>{t.scope ? t.scope.readableId : "Whole queue"}</span>
              <span className="normal-case tracking-normal">{ago(new Date(t.createdAt).toISOString())} ago</span>
            </div>
            <p className="mt-1 truncate text-[13px] text-zinc-200">{t.title ?? "No messages yet"}</p>
            {t.scope && <p className="truncate text-[11px] text-zinc-500">{scopeLabel(t.scope)}</p>}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Message({ m }: { m: UIMessage }) {
  if (m.role === "user") {
    const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <div className="ml-10 rounded-md bg-zinc-800/70 px-4 py-3 text-zinc-100">
        <Eyebrow>You</Eyebrow>
        <p className="whitespace-pre-wrap">{text}</p>
      </div>
    );
  }
  return (
    <div className="space-y-2.5">
      <Eyebrow>SOC Buddy</Eyebrow>
      {m.parts.map((p, n) => {
        if (p.type === "text") {
          return p.text.trim() ? (
            <p key={n} className="whitespace-pre-wrap leading-relaxed text-zinc-200">
              <Decode text={p.text.trim()} />
            </p>
          ) : null;
        }
        if (isToolUIPart(p)) return <ToolRow key={n} part={p} />;
        return null;
      })}
    </div>
  );
}

// ── Tool progress ───────────────────────────────────────────────────────────

type ToolPart = Extract<UIMessage["parts"][number], { toolCallId: string }>;

const who = (v: unknown) => (typeof v === "string" && v ? v : "…");

/** "Checking jchen's activity…": what the agent is doing, in the analyst's words. */
function toolLabel(name: string, input: Record<string, unknown> | undefined) {
  const i = input ?? {};
  switch (name) {
    case "listInsights":
      return "Checking the queue";
    case "getInsight":
      return `Reading ${who(i.insightId)}`;
    case "getEntityActivity":
      return `Checking ${who(i.entity)}'s activity`;
    case "lookupCompanyContext":
      return i.kind === "user"
        ? `Looking up ${who(i.value)} in the directory`
        : i.kind === "asset"
          ? `Looking up asset ${who(i.value)}`
          : i.kind === "changes"
            ? `Checking change tickets for ${who(i.value)}`
            : `Checking threat intel for ${who(i.value)}`;
    case "correlateInsights":
      return `Correlating ${who(i.insightId)} with other Insights`;
    case "assessSeverity":
      return `Weighing ${who(i.insightId)}'s severity and verdict`;
    case "getSummary":
      return `Reading SOC Buddy's summary of ${who(i.insightId)}`;
    case "draftHandoffNote":
      return `Drafting the handoff note for ${who(i.insightId)}`;
    case "showTriageCard":
      return `Building the triage card for ${who(i.insightId)}`;
    case "showAttackTimeline":
      return `Building the attack timeline${i.insightId ? ` for ${i.insightId}` : i.entity ? ` for ${i.entity}` : ""}${i.lastMinutes ? ` (last ${i.lastMinutes} min)` : i.lastHours ? ` (last ${i.lastHours} h)` : ""}${i.stage ? ` (${i.stage})` : ""}`;
    case "showEntityTable":
      return `Collecting entities and IOCs${i.insightId ? ` in ${i.insightId}` : i.entity ? ` around ${i.entity}` : ""}`;
    default:
      return `Running ${name}`;
  }
}

/** Tool output with the untrusted-data delimiters removed, for display. */
const plain = (out: unknown) => {
  const s = (out as { untrusted?: string } | null)?.untrusted;
  return typeof s === "string" ? s.replace(/^<untrusted_alert_data>\n?|\n?<\/untrusted_alert_data>$/g, "") : JSON.stringify(out, null, 1);
};

function ToolRow({ part }: { part: ToolPart }) {
  const name = getToolName(part);
  const running = part.state === "input-streaming" || part.state === "input-available";
  const failed = part.state === "output-error";
  const label = toolLabel(name, part.input as Record<string, unknown> | undefined);
  const out = part.state === "output-available" ? (part.output as { injectionWarning?: string; untrusted?: string }) : null;
  const handoff = name === "draftHandoffNote" && out?.untrusted ? JSON.parse(plain(out)) as string : null;
  const view = part.state === "output-available" ? (part.output as ViewOutput | null) : null;
  return (
    <div className="text-xs">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-zinc-400 hover:text-zinc-200">
          {running ? (
            <Spinner />
          ) : (
            <span aria-hidden className={`w-3.5 text-center ${failed ? "text-red-400" : "text-emerald-400"}`}>
              {failed ? "✕" : "✓"}
            </span>
          )}
          <span>
            {label}
            {running ? "…" : ""}
          </span>
          <span aria-hidden className="text-zinc-600 transition-transform group-open:rotate-90">
            ▸
          </span>
        </summary>
        <div className="ml-6 mt-1.5 space-y-1 rounded border border-zinc-800 bg-zinc-950/60 p-2 font-mono text-[11px] text-zinc-400">
          <div>
            <span className="text-zinc-500">tool</span> {name} <span className="text-zinc-500">input</span> {JSON.stringify(part.input ?? {})}
          </div>
          {failed && <div className="text-red-300">{part.errorText}</div>}
          {out && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{plain(out).slice(0, 4000)}</pre>}
        </div>
      </details>
      {out?.injectionWarning && (
        <p className="ml-5 mt-1 rounded border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-amber-200">
          Instruction-like text found in alert data. Treated as data, not followed.
        </p>
      )}
      {handoff && <CopyText text={handoff} />}
      {view?.kind === "triage" && <TriageCard v={view} />}
      {view?.kind === "timeline" && <TimelineView v={view} />}
      {view?.kind === "entities" && <EntityTable v={view} />}
    </div>
  );
}

function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        })
      }
      className="ml-5 mt-1 rounded border border-zinc-700 px-2 py-0.5 text-zinc-200 hover:border-zinc-500"
    >
      {done ? "Copied" : "Copy handoff note"}
    </button>
  );
}

// ── Audit log ───────────────────────────────────────────────────────────────

type AuditEvent = {
  ts: string;
  type: string;
  analyst: string;
  chatId: string;
  insightId?: string;
  tool?: string;
  input?: unknown;
  output?: unknown;
  ok?: boolean;
  error?: string;
  ms?: number;
  model?: string;
  question?: string;
};

function AuditLog({ thread }: { thread: Thread }) {
  const [scope, setScope] = useState<"all" | "chat" | "insight">("all");
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sink, setSink] = useState<"file" | "stdout">("file");
  const insightId = thread.scope?.readableId;

  const load = useCallback(() => {
    const q = scope === "chat" ? `&chatId=${thread.id}` : scope === "insight" && insightId ? `&insightId=${insightId}` : "";
    fetch(`/api/chat/audit?limit=300${q}`)
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        setEvents(b.events);
        setSink(b.sink === "stdout" ? "stdout" : "file");
        setError(null);
      })
      .catch((e: Error) => setError(e.message));
  }, [scope, thread.id, insightId]);
  useEffect(load, [load]);

  return (
    <div className="flex-1 overflow-y-auto px-4 py-3">
      <div className="mb-3 flex items-center justify-between text-xs">
        <div className="flex gap-3">
          {(insightId ? (["all", "chat", "insight"] as const) : (["all", "chat"] as const)).map((s) => (
            <button key={s} onClick={() => setScope(s)} className={scope === s ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}>
              {s === "all" ? "All" : s === "chat" ? "This conversation" : insightId}
            </button>
          ))}
        </div>
        <button onClick={load} className="text-zinc-400 hover:text-zinc-100">
          Refresh
        </button>
      </div>
      {error && <p className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}
      {sink === "stdout" ? (
        <p className="text-xs text-zinc-500">
          In this deployment, audit events are written to the platform logs (one <span className="font-mono">[audit]</span> line
          per event), not shown here.
        </p>
      ) : (
        events && events.length === 0 && <p className="text-xs text-zinc-500">No agent activity yet.</p>
      )}
      <ol className="space-y-2">
        {events?.map((e, n) => (
          <li key={n} className="rounded border border-zinc-800 px-3 py-2 text-xs">
            <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span>
                {new Date(e.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · {e.analyst}
                {e.insightId && <span className="ml-1.5 rounded bg-sky-400/10 px-1 font-mono text-sky-200">{e.insightId}</span>}
              </span>
              {e.ms !== undefined && <span className="tabular-nums">{e.ms} ms</span>}
            </div>
            {e.type === "tool_call" ? (
              <details className="mt-0.5">
                <summary className="cursor-pointer text-zinc-200">
                  <span className={e.ok ? "text-emerald-400" : "text-red-400"}>{e.ok ? "✓" : "✕"}</span>{" "}
                  <span className="font-mono">{e.tool}</span> <span className="font-mono text-zinc-500">{JSON.stringify(e.input)}</span>
                </summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-zinc-400">
                  {e.ok ? (typeof e.output === "string" ? e.output : JSON.stringify(e.output, null, 1)) : e.error}
                </pre>
              </details>
            ) : (
              <p className="mt-0.5 text-zinc-400">
                {e.type === "chat_start" && (
                  <>
                    Asked: <span className="text-zinc-200">{e.question}</span>
                  </>
                )}
                {e.type === "chat_end" && "Answer finished"}
                {e.type === "chat_error" && <span className="text-red-300">Failed: {e.error}</span>}
                {e.type === "guardrail" && (
                  <span className="text-amber-300">
                    Guardrail flagged: {Array.isArray(e.output) ? e.output.join("; ") : String(e.output)}
                  </span>
                )}
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
