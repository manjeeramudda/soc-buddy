"use client";

/**
 * One assistant for the whole app. Holds the chat threads and which one is
 * showing, so any part of SOC Buddy (a queue row's Ask, the corner chat icon on an open
 * review, the `a` shortcut) can open the same panel scoped to an Insight.
 *
 * DECISION: asking about a different Insight starts a fresh thread scoped to
 * it; earlier threads stay in the panel's History. Each thread keeps its own
 * AI SDK Chat instance, so switching back shows its messages as they were.
 */
import { Chat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

/** What the panel knows about a scoped Insight: enough for the chip and starters. Only `readableId` is sent. */
export type InsightScope = { readableId: string; name: string; entity: string; severity: string };

export type Thread = {
  id: string;
  scope: InsightScope | null;
  createdAt: number;
  title: string | null;
  chat: Chat<UIMessage>;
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
    chat: new Chat<UIMessage>({ id, transport: new DefaultChatTransport({ api: "/api/chat" }) }),
  };
}

export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  // Threads are only ever created in event handlers, never during render.
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const active = threads.find((t) => t.id === activeId) ?? null;

  const start = useCallback((scope: InsightScope | null) => {
    const t = makeThread(scope);
    setThreads((ts) => [t, ...ts]);
    setActiveId(t.id);
  }, []);

  const askAbout = useCallback(
    (scope: InsightScope | null) => {
      setOpen(true);
      const current = threads.find((t) => t.id === activeId);
      const same = current && (current.scope?.readableId ?? null) === (scope?.readableId ?? null);
      // Reuse an untouched thread rather than piling up empty ones.
      if (same) return;
      if (current && current.title === null && current.chat.messages.length === 0) {
        setThreads((ts) => ts.map((t) => (t.id === current.id ? { ...t, scope } : t)));
        return;
      }
      start(scope);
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

type ScopeSource = { readableId: string; name: string; entity: { value: string }; severity: string; recommendedSeverity?: string | null };

/** Build a scope from a queue row. */
export const scopeOf = (r: ScopeSource): InsightScope => ({ readableId: r.readableId, name: r.name, entity: r.entity.value, severity: r.recommendedSeverity ?? r.severity });

/** "Ask about this Insight": the per-row Ask button in the queue. */
export function AskButton({ row, compact = false, className = "" }: { row: ScopeSource; compact?: boolean; className?: string }) {
  const { askAbout } = useAssistant();
  return (
    <button
      data-assistant-keep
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

