"use client";

/**
 * One Insight, reviewed. Order follows how an analyst reads it:
 *  1. Plain English (one cached model call rewriting Sumo's triage)
 *  2. Sumo's verdict and key evidence (as Sumo wrote it)
 *  3. Signals timeline
 *  4. Company context, one button per lookup (soc-enrichment Lambda)
 *  5. Comments (the only change made to the Insight in Sumo)
 * Footer: containment (soc-response Lambda) and Open in Sumo.
 */
import { useCallback, useEffect, useState } from "react";
import type { ContainmentOption } from "@/lib/actions";
import type { Explanation } from "@/lib/explain";
import type { Comment, InsightDetail, Triage } from "@/lib/sumo";
import type { QueueRow } from "./queue";
import { mitreLabel } from "@/lib/glossary";
import { Decode, fmtTime, isTyping, SectionTitle, SeverityBadge, Term, VERDICT_TONE, VerdictText, verdictLabel } from "./ui";

type Detail = {
  insight: InsightDetail;
  triage: Triage | null;
  comments: Comment[];
  sumoUrl: string;
  containment: ContainmentOption[];
};

async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data as T;
}

export function Flyout({ row, onClose, onChanged }: { row: QueueRow; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Detail>(`/api/insights/${row.id}`)
      .then(setDetail)
      .catch((e: Error) => setError(e.message));
  }, [row.id]);
  useEffect(load, [load]);

  const [explanation, setExplanation] = useState<Explanation | null>(null);

  // Esc closes; c jumps to the comment box. (j/k between Insights lives in
  // the queue; e for evidence lives in SumoVerdict.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (isTyping(e)) return;
      if (e.key === "c") {
        const box = document.getElementById(`comment-${row.id}`);
        if (box) {
          e.preventDefault();
          box.scrollIntoView({ block: "center", behavior: "smooth" });
          box.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, row.id]);

  // DECISION: show the comment Sumo returned instead of re-reading the
  // list. Sumo's comment list lags a write by a moment, so an immediate
  // re-read can miss it.
  const addLocal = (c: Comment | null) => {
    if (c) setDetail((d) => (d && !d.comments.some((x) => x.id === c.id) ? { ...d, comments: [...d.comments, c] } : d));
    onChanged();
  };

  return (
    <div className="fixed inset-0 z-10 flex justify-end bg-black/40" onClick={onClose}>
      <aside
        role="dialog"
        aria-label={`${row.readableId} review`}
        className="flex h-full w-full max-w-2xl flex-col border-l border-zinc-800 bg-zinc-950"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-zinc-800 px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <span className="font-mono">{row.readableId}</span>
                <SeverityBadge s={row.severity} />
                <span>{row.status}</span>
                <span>·</span>
                <span>
                  Sumo AI: <VerdictText v={row.verdict} />
                </span>
              </div>
              <h2 className="mt-1 text-lg font-semibold">{row.name}</h2>
              <div className="mt-1 text-sm text-zinc-400">
                <span className="font-mono">{row.entity.value}</span> · {row.entity.type}
              </div>
            </div>
            <button onClick={onClose} className="text-zinc-500 hover:text-zinc-200" aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-sm">
          {error && <p className="text-red-300">Couldn&apos;t load this Insight: {error}</p>}
          {!detail && !error && <p className="text-zinc-500">Loading from Sumo…</p>}
          {detail && (
            <>
              <PlainEnglish id={row.id} onLoaded={setExplanation} />
              <SumoVerdict triage={detail.triage} />
              <Timeline signals={detail.insight.signals} mitre={detail.insight.mitre} />
              <CompanyContext insight={detail.insight} />
              <Comments id={row.id} comments={detail.comments} onAdded={addLocal} />
            </>
          )}
        </div>

        {detail && <Footer row={row} detail={detail} explanation={explanation} onContained={addLocal} />}
      </aside>
    </div>
  );
}

// ── 1. Plain English ────────────────────────────────────────────────────────

const SECTION_LABEL = [
  ["what", "What happened"],
  ["why", "Why it matters"],
  ["next", "What to do next"],
] as const;

function PlainEnglish({ id, onLoaded }: { id: string; onLoaded: (e: Explanation) => void }) {
  const [exp, setExp] = useState<Explanation | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // busy starts true for the first load; Regenerate sets it before calling.
  const run = useCallback(
    (regenerate: boolean) => {
      api<Explanation>(`/api/insights/${id}/explain`, { regenerate })
        .then((e) => {
          setExp(e);
          setError(null);
          onLoaded(e);
        })
        .catch((e: Error) => setError(e.message))
        .finally(() => setBusy(false));
    },
    [id, onLoaded],
  );
  useEffect(() => run(false), [run]);

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex items-center justify-between">
        <SectionTitle>SOC Buddy summary</SectionTitle>
        <button
          onClick={() => {
            setBusy(true);
            run(true);
          }}
          disabled={busy}
          className="text-xs text-zinc-500 hover:text-zinc-200 disabled:opacity-40"
        >
          Regenerate
        </button>
      </div>
      {busy && !exp && <p className="mt-2 animate-pulse text-zinc-500">Rewriting Sumo&apos;s triage…</p>}
      {error && <p className="mt-2 text-red-300">{error}</p>}
      {exp && (
        <>
          {exp.sections ? (
            <dl className={`mt-3 space-y-2.5 ${busy ? "opacity-50" : ""}`}>
              {SECTION_LABEL.map(([k, label]) => (
                <div key={k}>
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">{label}</dt>
                  <dd className="mt-0.5 leading-relaxed text-zinc-100">
                    <Decode text={exp.sections![k]} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={`mt-2 leading-relaxed text-zinc-100 ${busy ? "opacity-50" : ""}`}>
              <Decode text={exp.text} />
            </p>
          )}
          <p className="mt-2 text-[11px] text-zinc-500">
            {exp.source === "model" ? (
              <>
                Rewritten from Sumo&apos;s triage by {exp.model}
                {exp.cached ? " · cached, no new model call" : exp.ms ? ` · ${(exp.ms / 1000).toFixed(1)}s` : ""}. Adds no new facts.
              </>
            ) : (
              <>Model unavailable ({exp.model}), showing Sumo&apos;s own summary. {exp.error}</>
            )}
          </p>
        </>
      )}
    </section>
  );
}

// ── 2. Sumo's verdict ───────────────────────────────────────────────────────

function SumoVerdict({ triage }: { triage: Triage | null }) {
  // Sumo's evidence is long; the plain-English card above is the short read.
  // Titles stay visible, details open on demand.
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const count = triage?.keyEvidence.length ?? 0;
  // e toggles Expand all / Collapse all.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "e" || isTyping(e) || !count) return;
      setOpen((prev) => (prev.size === count ? new Set() : new Set(Array.from({ length: count }, (_, n) => n))));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count]);
  if (!triage) {
    return (
      <section>
        <SectionTitle>Sumo AI verdict</SectionTitle>
        <p className="mt-2 text-zinc-500">Sumo hasn&apos;t triaged this Insight. Review the signals below.</p>
      </section>
    );
  }
  const items = triage.keyEvidence;
  const allOpen = items.length > 0 && open.size === items.length;
  const toggle = (n: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <SectionTitle note="from Sumo's AI SOC Analyst, as written">Sumo AI verdict</SectionTitle>
        {items.length > 0 && (
          <button
            onClick={() => setOpen(allOpen ? new Set() : new Set(items.map((_, n) => n)))}
            className="shrink-0 text-xs text-zinc-400 hover:text-zinc-200"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>
      <p className="mt-2">
        <VerdictText v={triage.verdict} className="text-base font-semibold" />
        {triage.recommendedSeverity && (
          <span className="ml-2 text-zinc-400">
            · recommends severity <SeverityBadge s={triage.recommendedSeverity} />
          </span>
        )}
      </p>
      {items.length > 0 && (
        <p className="mt-1 text-xs text-zinc-500">
          {items.length} evidence item{items.length === 1 ? "" : "s"} · click one for Sumo&apos;s reasoning and root cause
        </p>
      )}
      <ol className="mt-3 space-y-2">
        {items.map((e, n) => {
          const isOpen = open.has(n);
          const panelId = `evidence-${n}`;
          return (
            <li key={n} className="rounded border border-zinc-800">
              <button
                onClick={() => toggle(n)}
                aria-expanded={isOpen}
                aria-controls={panelId}
                className="flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-zinc-900/60"
              >
                <span className="mt-0.5 w-4 shrink-0 text-xs tabular-nums text-zinc-500">{n + 1}</span>
                <span className="flex-1 font-medium text-zinc-200">{stripTicks(e.title)}</span>
                <span aria-hidden className={`mt-0.5 shrink-0 text-xs text-zinc-500 transition-transform ${isOpen ? "rotate-90" : ""}`}>
                  ▶
                </span>
              </button>
              {isOpen && (
                <div id={panelId} className="px-3 pb-3 pl-9">
                  <p className="text-zinc-400">
                    <Decode text={stripTicks(e.reasoning)} />
                  </p>
                  {e.signals.map((s, k) => (
                    <div key={k} className="mt-2 border-l border-zinc-800 pl-3 text-xs">
                      <span className={VERDICT_TONE[s.verdict] ?? "text-zinc-400"}>{s.title}</span>
                      <div className="mt-0.5 text-zinc-400">
                        <span className="text-zinc-500">Root cause: </span>
                        <Decode text={stripTicks(s.rootCause)} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const stripTicks = (s: string) => s.replace(/`/g, "");

// ── 3. Signals timeline ─────────────────────────────────────────────────────

function Timeline({ signals, mitre }: { signals: InsightDetail["signals"]; mitre: string[] }) {
  return (
    <section>
      <SectionTitle note={`${signals.length} signals, oldest first`}>Signals timeline</SectionTitle>
      <ol className="relative mt-3 space-y-4 border-l border-zinc-800 pl-5">
        {signals.map((s) => (
          <li key={s.id}>
            <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border border-zinc-600 bg-zinc-900" />
            <div className="text-xs text-zinc-500">
              {fmtTime(s.time)} · {s.stage} · severity {s.severity}
            </div>
            <div className="text-zinc-200">{s.name}</div>
            {s.summary && (
              <div className="mt-0.5 text-xs text-zinc-400">
                <Decode text={stripTicks(s.summary)} />
              </div>
            )}
          </li>
        ))}
      </ol>
      {mitre.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {mitre.map((m) => {
            const { label, meaning } = mitreLabel(m);
            return (
              <span key={m} className="rounded bg-zinc-800 px-2 py-1 font-mono text-xs text-zinc-300">
                <Term term={label} meaning={meaning} />
              </span>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ── 4. Company context ──────────────────────────────────────────────────────

type Kind = "user" | "asset" | "changes" | "intel";
const KIND_LABEL: Record<Kind, string> = { user: "User", asset: "Asset", changes: "Changes", intel: "Intel" };
type Lookup = { kind: Kind; value: string };
type LookupResult = { result: Record<string, unknown>; ms: number } | { error: string } | "loading";

/** One button per lookup the Insight's own data supports. No guessing. */
function lookupsFor(i: InsightDetail): Lookup[] {
  const isHost = i.entity.type.includes("hostname");
  const users = new Set([...(isHost ? [] : [i.entity.value]), ...i.signals.flatMap((s) => s.users)]);
  const hosts = new Set([...(isHost ? [i.entity.value] : []), ...i.signals.flatMap((s) => s.hosts)]);
  const ips = new Set(i.signals.flatMap((s) => s.ips));
  return [
    ...[...users].map((value) => ({ kind: "user" as const, value })),
    ...[...hosts].map((value) => ({ kind: "asset" as const, value })),
    { kind: "changes" as const, value: i.entity.value },
    ...[...ips].map((value) => ({ kind: "intel" as const, value })),
  ];
}

function CompanyContext({ insight }: { insight: InsightDetail }) {
  const [results, setResults] = useState<Record<string, LookupResult>>({});
  const lookups = lookupsFor(insight);
  const key = (l: Lookup) => `${l.kind}:${l.value}`;

  const run = (l: Lookup) => {
    setResults((r) => ({ ...r, [key(l)]: "loading" }));
    api<{ result: Record<string, unknown>; ms: number }>("/api/context", l)
      .then((res) => setResults((r) => ({ ...r, [key(l)]: res })))
      .catch((e: Error) => setResults((r) => ({ ...r, [key(l)]: { error: e.message } })));
  };

  return (
    <section>
      <SectionTitle note="what Sumo can't see · soc-enrichment Lambda (AWS)">Company context</SectionTitle>
      <div className="mt-2 flex flex-wrap gap-2">
        {lookups.map((l) => {
          const r = results[key(l)];
          return (
            <button
              key={key(l)}
              onClick={() => run(l)}
              disabled={r === "loading"}
              className={`rounded border px-2.5 py-1 text-xs ${r && r !== "loading" ? "border-zinc-600 text-zinc-200" : "border-zinc-800 text-zinc-300 hover:border-zinc-600"} disabled:opacity-50`}
            >
              <span className="text-zinc-500">{KIND_LABEL[l.kind]}:</span> <span className="font-mono">{l.value}</span>
              {r === "loading" && " …"}
            </button>
          );
        })}
      </div>
      <div className="mt-3 space-y-2">
        {lookups.map((l) => {
          const r = results[key(l)];
          if (!r || r === "loading") return null;
          return (
            <div key={key(l)} className="rounded border border-zinc-800 px-3 py-2">
              <div className="text-[11px] text-zinc-500">
                {KIND_LABEL[l.kind]} · <span className="font-mono">{l.value}</span>
                {"ms" in r && ` · ${r.ms} ms`}
              </div>
              {"error" in r ? <p className="mt-1 text-red-300">{r.error}</p> : <ContextResult kind={l.kind} result={r.result} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ContextResult({ kind, result }: { kind: Kind; result: Record<string, unknown> }) {
  if (result.found === false) return <p className="mt-1 text-zinc-500">No record in the company directory.</p>;
  if (kind === "changes") {
    const changes = (result.changes as Record<string, unknown>[]) ?? [];
    if (!changes.length) return <p className="mt-1 text-zinc-400">No approved changes affect this entity.</p>;
    return <Fields obj={changes} />;
  }
  const { userId, hostId, indicator, value, ...rest } = result;
  void userId;
  void hostId;
  void indicator;
  void value;
  return <Fields obj={rest} highlight={kind === "intel" ? "verdict" : kind === "asset" ? "criticality" : undefined} />;
}

function Fields({ obj, highlight }: { obj: unknown; highlight?: string }) {
  if (Array.isArray(obj)) {
    return (
      <div className="mt-1 space-y-1">
        {obj.map((o, n) => (
          <Fields key={n} obj={o} />
        ))}
      </div>
    );
  }
  if (!obj || typeof obj !== "object") return <span className="text-zinc-300">{String(obj)}</span>;
  return (
    <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-xs">
      {Object.entries(obj as Record<string, unknown>).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-zinc-500">{k}</dt>
          <dd className={k === highlight ? "font-medium text-orange-200" : "text-zinc-300"}>
            {v === null ? "–" : typeof v === "object" ? JSON.stringify(v) : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ── 5. Comments ─────────────────────────────────────────────────────────────

function Comments({ id, comments, onAdded }: { id: string; comments: Comment[]; onAdded: (c: Comment) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    setBusy(true);
    api<Comment>(`/api/insights/${id}/comments`, { body: text })
      .then((c) => {
        setText("");
        setError(null);
        onAdded(c);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <section>
      <SectionTitle note="saved on the Insight in Sumo">Comments</SectionTitle>
      <ul className="mt-2 space-y-2">
        {comments.map((c) => (
          <li key={c.id} className="rounded border border-zinc-800 px-3 py-2">
            <div className="text-[11px] text-zinc-500">
              {c.author} · {fmtTime(c.time)}
            </div>
            <p className="mt-0.5 whitespace-pre-wrap text-zinc-300">{c.body}</p>
          </li>
        ))}
        {comments.length === 0 && <li className="text-zinc-500">No comments yet.</li>}
      </ul>
      <label htmlFor={`comment-${id}`} className="sr-only">
        Add a comment
      </label>
      <textarea
        id={`comment-${id}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        placeholder="Add a review note…"
        className="mt-3 w-full rounded border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none"
      />
      <div className="mt-2 flex items-center gap-3">
        <button
          onClick={add}
          disabled={busy || !text.trim()}
          className="rounded bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 disabled:opacity-40"
        >
          {busy ? "Adding…" : "Add comment"}
        </button>
        {error && <span className="text-xs text-red-300">{error}</span>}
      </div>
    </section>
  );
}

// ── Footer: containment + Open in Sumo ──────────────────────────────────────

type ContainResult = {
  action: { id: string; type: string; target: string; replayed: boolean };
  comment: Comment | null;
  commentError?: string;
};

/**
 * A plain-text summary to paste into Slack, a ticket or a shift handoff.
 * Built from what's already on screen; no model call.
 */
function handoffNote(row: QueueRow, detail: Detail, exp: Explanation | null) {
  const t = detail.triage;
  const sev = t?.recommendedSeverity && t.recommendedSeverity !== row.severity
    ? `${t.recommendedSeverity} (Sumo AI, was ${row.severity})`
    : row.severity;
  const actions = detail.comments.filter((c) => c.body.startsWith("[SOC Buddy]")).map((c) => c.body.split("\n")[0]);
  const s = exp?.sections;
  return [
    `*${row.readableId} · ${row.name}*`,
    `Entity: ${row.entity.value} (${row.entity.type})`,
    `Sumo AI verdict: ${verdictLabel(t?.verdict ?? null)} · severity ${sev}${row.confidence !== null ? ` · confidence ${Math.round(row.confidence * 100)}%` : ""}`,
    "",
    ...(s
      ? [`What happened: ${s.what}`, `Why it matters: ${s.why}`, `Next: ${s.next}`]
      : exp
        ? [`Summary: ${exp.text}`]
        : []),
    ...(t?.keyEvidence.length
      ? ["", "Key evidence:", ...t.keyEvidence.slice(0, 3).map((e) => `- ${stripTicks(e.title)}`)]
      : []),
    ...(actions.length ? ["", "Actions taken:", ...actions.map((a) => `- ${a}`)] : []),
    "",
    `Open in Sumo: ${detail.sumoUrl}`,
  ].join("\n");
}

function CopyHandoff({ text }: { text: () => string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = () => {
    navigator.clipboard
      .writeText(text())
      .then(() => setState("copied"))
      .catch(() => setState("failed"))
      .finally(() => setTimeout(() => setState("idle"), 2000));
  };
  return (
    <button
      onClick={copy}
      className="rounded border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200 hover:border-zinc-500"
      title="Copy a summary for Slack, a ticket or the shift handoff"
    >
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : "Copy handoff note"}
    </button>
  );
}

function Footer({
  row,
  detail,
  explanation,
  onContained,
}: {
  row: QueueRow;
  detail: Detail;
  explanation: Explanation | null;
  onContained: (c: Comment | null) => void;
}) {
  const id = row.id;
  const [pending, setPending] = useState<ContainmentOption | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ContainResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const confirm = () => {
    if (!pending) return;
    setBusy(true);
    api<ContainResult>(`/api/insights/${id}/contain`, { type: pending.type, target: pending.target ?? target })
      .then((r) => {
        setResult(r);
        setError(null);
        setPending(null);
        setTarget("");
        onContained(r.comment);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const finalTarget = pending?.target ?? target.trim();

  return (
    <div className="space-y-3 border-t border-zinc-800 px-6 py-4">
      {pending && (
        <div className="rounded border border-sky-500/40 bg-sky-500/5 px-3 py-3 text-sm">
          <div>
            {pending.label}
            {pending.target ? (
              <>
                {" "}
                on <span className="font-mono">{pending.target}</span>?
              </>
            ) : (
              "?"
            )}
            <span className="text-zinc-400"> This runs soc-response in your AWS account and adds an audit comment in Sumo.</span>
          </div>
          {!pending.target && (
            <input
              autoFocus
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder={pending.targetLabel}
              aria-label={pending.targetLabel}
              className="mt-2 w-full rounded border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm focus:border-zinc-500 focus:outline-none"
            />
          )}
          <div className="mt-2 flex gap-2">
            <button
              onClick={confirm}
              disabled={busy || !finalTarget}
              className="rounded bg-sky-200 px-3 py-1 text-sm font-medium text-zinc-900 disabled:opacity-40"
            >
              {busy ? "Running…" : "Confirm"}
            </button>
            <button onClick={() => setPending(null)} disabled={busy} className="rounded border border-zinc-700 px-3 py-1 text-sm">
              Cancel
            </button>
          </div>
        </div>
      )}
      {result && (
        <p className="text-xs text-emerald-300">
          {result.action.replayed ? "Already done earlier, nothing re-run" : "Done"}: action{" "}
          <span className="font-mono">{result.action.id}</span> on <span className="font-mono">{result.action.target}</span>.
          {result.commentError ? ` Audit comment failed: ${result.commentError}` : " Audit comment added in Sumo."}
        </p>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {detail.containment.map((o) => (
          <button
            key={o.type}
            onClick={() => {
              setPending(o);
              setResult(null);
              setError(null);
            }}
            disabled={busy}
            className="rounded bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-900 hover:bg-white disabled:opacity-40"
          >
            {o.label}
            {o.target && <span className="ml-1 font-mono text-xs text-zinc-600">{o.target}</span>}
          </button>
        ))}
        {detail.containment.length === 0 && (
          <span className="text-xs text-zinc-500">
            No containment offered: Sumo&apos;s verdict is <VerdictText v={detail.triage?.verdict ?? null} />.
          </span>
        )}
        <span className="ml-auto" />
        <CopyHandoff text={() => handoffNote(row, detail, explanation)} />
        <a
          href={detail.sumoUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded border border-zinc-700 px-3 py-1.5 text-sm hover:border-zinc-500"
        >
          Open in Sumo ↗
        </a>
      </div>
    </div>
  );
}
