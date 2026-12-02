"use client";

/**
 * Generative UI for the assistant: the agent's view tools return structured
 * data (built by code from the app API, not written by the model) and these
 * components render it in SOC Buddy's own style. The text inside comes from
 * alerts and is shown as plain text; React never treats it as markup.
 *
 * Shapes mirror agent-backend/src/views.ts.
 */
import { mitreLabel } from "@/lib/glossary";
import { hasVerdict } from "@/lib/verdict";
import { Decode, fmtTime, SeverityBadge, Term, toMs, VerdictText } from "./ui";

export type TriageOutput = {
  kind: "triage";
  insight: { id: string; name: string; entity: { type: string; value: string }; status: string; created: string };
  verdict: string | null;
  confidence: number | null;
  severity: { original: string; recommended: string | null; change: "raised" | "lowered" | "unchanged" };
  evidence: { title: string; reasoning: string }[];
  rootCauses: { signal: string; verdict: string; rootCause: string }[];
  stages: string[];
  mitre: string[];
  signalCount: number;
  assessment: string | null;
  injection?: string[];
  sumoUrl: string;
};

export type TimelineOutput = {
  kind: "timeline";
  title: string;
  insights: string[];
  filters: string[];
  window: { from: string | null; to: string | null };
  totalEvents: number;
  events: {
    time: string;
    insight: string;
    stage: string;
    name: string;
    severity: number;
    summary: string;
    details: string[];
    users: string[];
    hosts: string[];
    ips: string[];
  }[];
  mitre: string[];
};

export type EntitiesOutput = {
  kind: "entities";
  title: string;
  insights: string[];
  rows: {
    value: string;
    type: "user" | "host" | "ip";
    role: "Insight entity" | "in signals";
    insights: string[];
    signals: number;
    firstSeen: string | null;
    lastSeen: string | null;
    context: string | null;
    risk: "high" | "medium" | "low" | null;
  }[];
};

export type ViewOutput = TriageOutput | TimelineOutput | EntitiesOutput;

const stripTicks = (s: string) => s.replace(/`/g, "");

const Card = ({ eyebrow, aside, children }: { eyebrow: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) => (
  <section className="mt-2 rounded-md border border-zinc-700/70 bg-zinc-950/60 text-[13px]">
    <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">
      <span className="truncate">{eyebrow}</span>
      {aside}
    </div>
    <div className="px-3 py-3">{children}</div>
  </section>
);

const Mitre = ({ tags }: { tags: string[] }) =>
  tags.length ? (
    <div className="mt-3 flex flex-wrap gap-1">
      {tags.map((m) => {
        const { label, meaning } = mitreLabel(m);
        return (
          <span key={m} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
            <Term term={label} meaning={meaning} />
          </span>
        );
      })}
    </div>
  ) : null;

// ── Triage card ─────────────────────────────────────────────────────────────

export function TriageCard({ v }: { v: TriageOutput }) {
  const pct = v.confidence === null || !hasVerdict(v.verdict) ? null : Math.round(v.confidence * 100);
  return (
    <Card
      eyebrow={`Triage · ${v.insight.id} · ${v.insight.entity.value}`}
      aside={
        <a href={v.sumoUrl} target="_blank" rel="noreferrer" className="normal-case tracking-normal text-zinc-400 hover:text-zinc-100">
          Sumo ↗
        </a>
      }
    >
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
        <div>
          <p className="text-[11px] text-zinc-500">Sumo AI verdict</p>
          <VerdictText v={v.verdict} created={v.insight.created} className="text-base font-semibold" />
        </div>
        {pct !== null && (
          <div className="min-w-24">
            <p className="text-[11px] text-zinc-500">Confidence</p>
            <div className="flex items-center gap-2">
              <span className="font-semibold tabular-nums">{pct}%</span>
              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-zinc-800" aria-hidden>
                <span className="block h-full rounded-full bg-sky-300" style={{ width: `${pct}%` }} />
              </span>
            </div>
          </div>
        )}
        <div>
          <p className="text-[11px] text-zinc-500">Severity</p>
          <div className="flex items-center gap-1.5">
            {v.severity.change === "unchanged" ? (
              <SeverityBadge s={v.severity.original} />
            ) : (
              <>
                <SeverityBadge s={v.severity.original} />
                <span className="text-zinc-500" aria-label={v.severity.change}>
                  →
                </span>
                <SeverityBadge s={v.severity.recommended!} />
                <span className="text-[11px] text-zinc-400">{v.severity.change} by Sumo AI</span>
              </>
            )}
          </div>
        </div>
      </div>

      {v.injection && v.injection.length > 0 && (
        <p className="mt-3 rounded border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-xs text-amber-200">
          This Insight&apos;s alert data contains instruction-like text ({v.injection.map((x) => `“${x}”`).join(", ")}). Treated as data and
          not followed; it&apos;s itself a suspicious sign.
        </p>
      )}
      {v.assessment && (
        <div className="mt-3 rounded border-l-2 border-sky-400/60 bg-sky-400/5 px-3 py-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-500">SOC Buddy&apos;s read</p>
          <p className="mt-1 leading-relaxed text-zinc-200">
            <Decode text={v.assessment} />
          </p>
        </div>
      )}

      {v.evidence.length > 0 && (
        <>
          <p className="mt-3 text-[11px] text-zinc-500">Reasoning · from Sumo&apos;s AI SOC Analyst</p>
          <ol className="mt-1.5 space-y-1.5">
            {v.evidence.map((e, n) => (
              <li key={n}>
                <details className="group rounded border border-zinc-800">
                  <summary className="flex cursor-pointer list-none items-start gap-2 px-2.5 py-1.5 hover:bg-zinc-900/60">
                    <span className="mt-px w-3 shrink-0 text-[11px] tabular-nums text-zinc-500">{n + 1}</span>
                    <span className="flex-1 text-zinc-200">{stripTicks(e.title)}</span>
                    <span aria-hidden className="text-[10px] text-zinc-500 transition-transform group-open:rotate-90">
                      ▶
                    </span>
                  </summary>
                  <p className="px-2.5 pb-2 pl-7 text-xs leading-relaxed text-zinc-400">
                    <Decode text={stripTicks(e.reasoning)} />
                  </p>
                </details>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="mt-3 text-[11px] text-zinc-500">
        {v.signalCount} signal{v.signalCount === 1 ? "" : "s"}
        {v.stages.length > 0 && ` · ${v.stages.join(" → ")}`}
      </p>
      <Mitre tags={v.mitre} />
    </Card>
  );
}

// ── Attack timeline ─────────────────────────────────────────────────────────

const STAGE_TONE: Record<string, string> = {
  "Initial Access": "text-orange-300",
  "Credential Access": "text-red-300",
  "Defense Evasion": "text-amber-200",
  Execution: "text-red-300",
  Collection: "text-orange-300",
  "Command and Control": "text-red-300",
  Exfiltration: "text-red-300",
};

const span = (from: string | null, to: string | null) => {
  if (!from || !to) return null;
  const m = Math.round((toMs(to) - toMs(from)) / 60_000);
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${(m / 60).toFixed(m < 600 ? 1 : 0)} h` : `${Math.round(m / 1440)} days`;
};

export function TimelineView({ v }: { v: TimelineOutput }) {
  const length = span(v.window.from, v.window.to);
  return (
    <Card
      eyebrow={v.title}
      aside={
        <span className="normal-case tracking-normal">
          {v.events.length === v.totalEvents ? `${v.events.length} events` : `${v.events.length} of ${v.totalEvents} events`}
        </span>
      }
    >
      {(v.filters.length > 0 || length) && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
          {v.filters.map((f) => (
            <span key={f} className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-sky-100">
              {f}
            </span>
          ))}
          {length && <span className="text-zinc-500">spans {length}</span>}
        </div>
      )}
      {v.events.length === 0 ? (
        <p className="text-zinc-500">No events match these filters.</p>
      ) : (
        <ol className="relative space-y-3 border-l border-zinc-800 pl-4">
          {v.events.map((e, n) => (
            <li key={n}>
              <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full border border-zinc-600 bg-zinc-900" />
              <div className="text-[11px] text-zinc-500">
                {fmtTime(e.time)} · <span className={STAGE_TONE[e.stage] ?? "text-zinc-300"}>{e.stage}</span> · sev {e.severity}
                {v.insights.length > 1 && <span className="ml-1 font-mono">· {e.insight}</span>}
              </div>
              <div className="text-zinc-100">{e.name}</div>
              {e.details[0] && (
                <p className="mt-0.5 line-clamp-2 text-xs text-zinc-400">
                  <Decode text={stripTicks(e.details[0])} />
                </p>
              )}
              {[...e.users, ...e.hosts, ...e.ips].length > 0 && (
                <p className="mt-0.5 font-mono text-[11px] text-zinc-500">{[...e.users, ...e.hosts, ...e.ips].join(" · ")}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      <Mitre tags={v.mitre} />
    </Card>
  );
}

// ── Entity / IOC table ──────────────────────────────────────────────────────

const RISK_TONE = { high: "text-red-300", medium: "text-orange-300", low: "text-zinc-300" } as const;
const TYPE_LABEL = { user: "User", host: "Host", ip: "IP" } as const;

export function EntityTable({ v }: { v: EntitiesOutput }) {
  return (
    <Card eyebrow={v.title} aside={<span className="normal-case tracking-normal">{v.rows.length} entities</span>}>
      <div className="-mx-3 -my-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[11px] text-zinc-500">
            <tr>
              <th className="px-3 py-2 font-normal">Entity</th>
              <th className="px-2 py-2 font-normal">Signals</th>
              <th className="px-3 py-2 font-normal">Context</th>
            </tr>
          </thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={`${r.type}:${r.value}`} className="border-t border-zinc-800 align-top">
                <td className="px-3 py-2">
                  <div className="font-mono text-zinc-100">{r.value}</div>
                  <div className="text-[11px] text-zinc-500">
                    {TYPE_LABEL[r.type]} · {r.role}
                  </div>
                </td>
                <td className="px-2 py-2 tabular-nums text-zinc-300">
                  {r.signals}
                  {r.lastSeen && <div className="text-[11px] text-zinc-500">{fmtTime(r.lastSeen)}</div>}
                </td>
                <td className={`px-3 py-2 ${r.risk ? RISK_TONE[r.risk] : "text-zinc-400"}`}>{r.context ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
