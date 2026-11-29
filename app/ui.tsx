/** Small shared UI pieces, in the style of soc-agent-vercel's design option A. */
import type { Verdict } from "@/lib/sumo";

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

const VERDICT_LABEL: Record<string, string> = {
  MALICIOUS: "Malicious",
  SUSPICIOUS: "Suspicious",
  BENIGN: "Benign",
  INCONCLUSIVE: "Inconclusive",
  IN_PROGRESS: "Sumo is triaging",
  NOT_STARTED: "Not triaged",
  ERROR: "Triage error",
};

export const verdictLabel = (v: Verdict | string | null) => (v ? (VERDICT_LABEL[v] ?? v) : "Not triaged");

export function SeverityBadge({ s }: { s: string }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ring-1 ${SEVERITY[s] ?? SEVERITY.LOW}`}>
      {s}
    </span>
  );
}

export function VerdictText({ v, className = "" }: { v: Verdict | string | null; className?: string }) {
  return <span className={`${v ? (VERDICT_TONE[v] ?? "text-zinc-400") : "text-zinc-500"} ${className}`}>{verdictLabel(v)}</span>;
}

/** Sumo returns some timestamps without a zone; they're UTC. */
export const toMs = (iso: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);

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
