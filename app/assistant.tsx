"use client";

/**
 * One assistant for the whole app. Holds the chat threads and which one is
 * showing, so any part of SOC Buddy (Next up card, a queue row, the review
 * flyout, the `a` shortcut) can open the same panel scoped to an Insight.
 *
 * DECISION: asking about a different Insight starts a fresh thread scoped to
 * it; earlier threads stay in the panel's History. Each thread keeps its own
 * AI SDK Chat instance, so switching back shows its messages as they were.
 */
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { verdictLabel } from "@/lib/verdict";

/** What the panel knows about a scoped Insight: enough for the chip, starters and the prefilled line. Only `readableId` is sent as scope. */
export type InsightScope = {
  readableId: string;
  name: string;
  entity: string;
  /** Sumo AI's recommended severity, else the Insight's own. */
  severity: string;
  originalSeverity: string;
  verdict: string | null;
  confidence: number | null;
};

/** Text placed in the input by "Ask about this Insight". `n` changes on every ask so the input can pick it up again. */
export type Draft = { text: string; n: number };

export type Thread = {
  id: string;
  scope: InsightScope | null;
  createdAt: number;
  title: string | null;
  chat: Chat<UIMessage>;
  draft: Draft | null;
};

type Assistant = {
  open: boolean;
  threads: Thread[];
  active: Thread | null;
  /** Opens the panel; with a different Insight than the active thread's, starts a new thread for it. */
  askAbout: (scope: InsightScope | null) => void;
  toggle: () => void;
  close: () => void;
  select: (id: string) => void;
  newThread: () => void;
  clearScope: () => void;
  setTitle: (id: string, title: string) => void;
};

const AssistantContext = createContext<Assistant | null>(null);

function makeThread(scope: InsightScope | null): Thread {
  const id = crypto.randomUUID();
  return {
    id,
    scope,
    createdAt: Date.now(),
    title: null,
    draft: null,
    chat: new Chat<UIMessage>({ id, transport: new DefaultChatTransport({ api: "/api/chat" }) }),
  };
}

export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // Threads are only ever created in event handlers, never during render.
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = threads.find((t) => t.id === activeId) ?? null;

  const start = useCallback((scope: InsightScope | null, draft: Draft | null = null) => {
    const t = { ...makeThread(scope), draft };
    setThreads((ts) => [t, ...ts]);
    setActiveId(t.id);
  }, []);

  const askAbout = useCallback(
    (scope: InsightScope | null) => {
      setOpen(true);
      // Prefill the input with the Insight's details; the analyst adds the question.
      const draft = scope ? { text: draftFor(scope), n: Date.now() } : null;
      const current = threads.find((t) => t.id === activeId);
      const same = current && (current.scope?.readableId ?? null) === (scope?.readableId ?? null);
      // Same Insight, or an untouched thread: reuse it rather than piling up empty ones.
      if (current && (same || (current.title === null && current.chat.messages.length === 0))) {
        setThreads((ts) => ts.map((t) => (t.id === current.id ? { ...t, scope, draft: draft ?? t.draft } : t)));
        return;
      }
      start(scope, draft);
    },
    [threads, activeId, start],
  );

  const value = useMemo<Assistant>(
    () => ({
      open,
      threads,
      active,
      askAbout,
      toggle: () => {
        if (!open && !active) start(null);
        setOpen(!open);
      },
      close: () => setOpen(false),
      select: (id) => {
        setActiveId(id);
        setOpen(true);
      },
      newThread: () => start(active?.scope ?? null),
      clearScope: () => {
        if (active) setThreads((ts) => ts.map((t) => (t.id === active.id ? { ...t, scope: null } : t)));
      },
      setTitle: (id, title) => setThreads((ts) => ts.map((t) => (t.id === id && t.title === null ? { ...t, title } : t))),
    }),
    [open, threads, active, askAbout, start],
  );

  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

export function useAssistant() {
  const a = useContext(AssistantContext);
  if (!a) throw new Error("useAssistant must be used inside <AssistantProvider>");
  return a;
}

/** "INSIGHT-2 · jchen · Credential Access": the Insight's ID, entity and the first part of its name. */
export const scopeLabel = (s: InsightScope) => `${s.readableId} · ${s.entity} · ${s.name.split(/ with | and |:/)[0]}`;

type ScopeSource = {
  readableId: string;
  name: string;
  entity: { value: string };
  severity: string;
  recommendedSeverity?: string | null;
  verdict?: string | null;
  confidence?: number | null;
};

/** Build a scope from a queue row. */
export const scopeOf = (r: ScopeSource): InsightScope => ({
  readableId: r.readableId,
  name: r.name,
  entity: r.entity.value,
  severity: r.recommendedSeverity ?? r.severity,
  originalSeverity: r.severity,
  verdict: r.verdict ?? null,
  confidence: r.confidence ?? null,
});

/**
 * The line "Ask about this Insight" puts in the input, e.g.
 * "INSIGHT-2 · Credential Access with … · jchen · Sumo AI: Malicious 65% · severity CRITICAL (was MEDIUM) — "
 * It's what the analyst already sees on screen; the server still loads the Insight itself from its ID.
 */
export function draftFor(s: InsightScope) {
  const verdict = `Sumo AI: ${verdictLabel(s.verdict)}${s.confidence !== null ? ` ${Math.round(s.confidence * 100)}%` : ""}`;
  const severity = `severity ${s.severity}${s.severity !== s.originalSeverity ? ` (was ${s.originalSeverity})` : ""}`;
  return `${s.readableId} · ${s.name} · ${s.entity} · ${verdict} · ${severity} — `;
}

/** "Ask about this Insight": the same action on the Next up card, each row and the review flyout. */
export function AskButton({ row, compact = false, className = "" }: { row: ScopeSource; compact?: boolean; className?: string }) {
  const { askAbout } = useAssistant();
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        askAbout(scopeOf(row));
      }}
      title={`Ask SOC Buddy about ${row.readableId} (a)`}
      aria-label={`Ask about ${row.readableId}`}
      className={`inline-flex items-center gap-1.5 rounded-md border border-zinc-700 text-zinc-200 hover:border-sky-400/60 hover:text-white ${compact ? "h-7 px-2 text-xs" : "h-8 px-3 text-[13px]"} ${className}`}
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      </svg>
      {compact ? "Ask" : "Ask about this Insight"}
    </button>
  );
}

