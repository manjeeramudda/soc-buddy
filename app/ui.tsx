/** Small shared UI pieces, in the style of soc-agent-vercel's design option A. */
import { useId } from "react";
import { decode } from "@/lib/glossary";
import type { Verdict } from "@/lib/sumo";
import { toMs, verdictLabel, verdictLabelAt } from "@/lib/verdict";

/**
 * Text with security jargon underlined. Hover or focus a term for a one-line
 * meaning from lib/glossary.ts (no model call).
 */
export function Decode({ text }: { text: string }) {
  return (
    <>
      {decode(text).map((s, n) => (s.meaning ? <Term key={n} term={s.text} meaning={s.meaning} /> : s.text))}
    </>
  );
}

/** True when a keystroke is going into a text field, so shortcuts stay out of the way. */
export function isTyping(e: KeyboardEvent) {
  const t = e.target;
  return (
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    (t instanceof Element && !!t.closest("input, textarea, select, [contenteditable='true']"))
  );
}

export function Term({ term, meaning }: { term: string; meaning: string }) {
  const id = useId();
  return (
    <span className="group relative inline">
      <button
        type="button"
        aria-describedby={id}
        className="cursor-help underline decoration-zinc-500 decoration-dotted underline-offset-[3px] hover:decoration-sky-400 focus:decoration-sky-400 focus:outline-none"
      >
        {term}
      </button>
      <span
        role="tooltip"
        id={id}
        className="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-1.5 w-64 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-normal normal-case leading-snug tracking-normal text-zinc-200 opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {meaning}
      </span>
    </span>
  );
}

export const SEVERITY: Record<string, string> = {
  CRITICAL: "bg-red-500/15 text-red-300 ring-red-500/40",
  HIGH: "bg-orange-500/15 text-orange-300 ring-orange-500/40",
  MEDIUM: "bg-amber-400/15 text-amber-200 ring-amber-400/40",
  LOW: "bg-sky-400/15 text-sky-200 ring-sky-400/40",
};

export const VERDICT_TONE: Record<string, string> = {
  MALICIOUS: "text-red-300",
  SUSPICIOUS: "text-orange-300",
  BENIGN: "text-emerald-300",
  INCONCLUSIVE: "text-zinc-300",
  IN_PROGRESS: "text-sky-300",
};

export { verdictLabel };

export function SeverityBadge({ s }: { s: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ring-1 ${SEVERITY[s] ?? SEVERITY.LOW}`}>
      {s}
    </span>
  );
}

/** Pass `created` (the Insight's) to show a triage that's been "in progress" too long as stalled. */
export function VerdictText({ v, created, className = "" }: { v: Verdict | string | null; created?: string; className?: string }) {
  const label = created ? verdictLabelAt(v, created) : verdictLabel(v);
  const stalled = label !== verdictLabel(v);
  const tone = stalled ? "text-amber-300" : v ? (VERDICT_TONE[v] ?? "text-zinc-400") : "text-zinc-500";
  return (
    <span
      className={`${tone} ${className}`}
      title={stalled ? "Sumo has reported this triage as in progress for over an hour. Review the signals yourself." : undefined}
    >
      {label}
    </span>
  );
}

export { toMs };

export function ago(iso: string, now = Date.now()) {
  const m = Math.max(0, Math.round((now - toMs(iso)) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

export const fmtTime = (iso: string) =>
  new Date(toMs(iso)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The buddy: two eyes and a smile on a sky tile. Same drawing as app/icon.svg. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <rect width="48" height="48" rx="12" fill="#38bdf8" />
      <path d="M18 17V23M30 17V23" stroke="#09090b" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M16 30Q24 36 32 30" fill="none" stroke="#09090b" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function SectionTitle({ children, note }: { children: React.ReactNode; note?: string }) {
  return (
    <h3 className="text-xs uppercase tracking-wide text-zinc-500">
      {children}
      {note && <span className="ml-2 normal-case tracking-normal text-zinc-600">{note}</span>}
    </h3>
  );
}
