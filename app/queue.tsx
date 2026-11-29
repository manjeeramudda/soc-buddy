"use client";

/**
 * SOC Buddy home: Sumo's Insights with Sumo's own AI verdicts.
 *
 * Layout follows soc-agent-vercel's option A (Elastic alerts page + Sumo
 * Cloud SIEM HUD): metrics, distributions, a queue, details in a flyout.
 * Every number here comes from Sumo; SOC Buddy computes nothing.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { InsightRow, Verdict } from "@/lib/sumo";
import { Flyout } from "./flyout";
import { ago, SeverityBadge, VerdictText, verdictLabel } from "./ui";

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const rank = (s: string) => SEVERITY_RANK[s] ?? 0;

export type QueueRow = InsightRow & { verdict: Verdict | null; recommendedSeverity: string | null; commentCount: number };
type QueueData = { insights: QueueRow[]; modelCallsToday: number };

const FILTERS = ["All", "Awaiting review", "Reviewed"] as const;
type Filter = (typeof FILTERS)[number];

export default function Queue() {
  const [data, setData] = useState<QueueData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("All");
  const [openId, setOpenId] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(() => {
    fetch("/api/insights")
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        setData(body);
        setError(null);
        setLoadedAt(Date.now());
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  const insights = useMemo(() => data?.insights ?? [], [data]);
  // Needs-a-human first: unreviewed before reviewed, then by the severity
  // Sumo's AI recommends (falling back to the Insight's own), newest first.
  const rows = useMemo(
    () =>
      insights
        .filter((i) => filter === "All" || (filter === "Reviewed" ? i.commentCount > 0 : i.commentCount === 0))
        .toSorted(
          (a, b) =>
            Number(a.commentCount > 0) - Number(b.commentCount > 0) ||
            rank(b.recommendedSeverity ?? b.severity) - rank(a.recommendedSeverity ?? a.severity) ||
            b.created.localeCompare(a.created),
        ),
    [insights, filter],
  );
  const count = (v: string) => insights.filter((i) => i.verdict === v).length;
  const open = insights.find((i) => i.id === openId) ?? null;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800 px-6 py-3">
        <div className="flex items-baseline gap-3">
          <span className="text-sm font-semibold tracking-tight">SOC Buddy</span>
          <span className="text-xs text-zinc-500">reviewing Sumo Cloud SIEM · no re-investigation</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-zinc-400">
          {loadedAt > 0 && <span>Updated {new Date(loadedAt).toLocaleTimeString()}</span>}
          <button onClick={load} className="rounded border border-zinc-800 px-2 py-1 hover:border-zinc-600 hover:text-zinc-200">
            Refresh
          </button>
        </div>
      </header>

      <main className="space-y-6 px-6 py-6">
        {error && (
          <div className="rounded border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            Couldn&apos;t load Insights from Sumo: {error}
          </div>
        )}

        <section className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Kpi label="Open insights" value={data ? insights.filter((i) => i.status !== "Closed").length : "–"} sub="in Sumo Cloud SIEM" />
          <Kpi label="Awaiting review" value={data ? insights.filter((i) => i.commentCount === 0).length : "–"} sub="no analyst comment yet" accent />
          <Kpi label="Malicious" value={data ? count("MALICIOUS") : "–"} sub="Sumo AI verdict" />
          <Kpi label="Suspicious" value={data ? count("SUSPICIOUS") : "–"} sub="Sumo AI verdict" />
          <Kpi label="Benign" value={data ? count("BENIGN") : "–"} sub="Sumo AI verdict" />
          <Kpi label="Model calls today" value={data ? data.modelCallsToday : "–"} sub="plain-English rewrites only" />
        </section>

        <section className="grid gap-3 md:grid-cols-2">
          <Panel title="Insights by Sumo severity">
            <Bars items={["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((s) => [s, insights.filter((i) => i.severity === s).length])} />
          </Panel>
          <Panel title="Sumo AI verdicts">
            <Bars
              items={["MALICIOUS", "SUSPICIOUS", "BENIGN", "INCONCLUSIVE"].map((v) => [verdictLabel(v), count(v)])}
            />
          </Panel>
        </section>

        <section className="rounded-lg border border-zinc-800">
          <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 px-4 py-3">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 text-xs ${filter === f ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"}`}
              >
                {f}
              </button>
            ))}
            <span className="ml-auto text-xs text-zinc-500">{data ? `${rows.length} insights` : "Loading from Sumo…"}</span>
          </div>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-zinc-500">
              <tr className="border-b border-zinc-800">
                <th className="px-4 py-2 font-normal">Insight</th>
                <th className="px-4 py-2 font-normal">Severity · Sumo → AI</th>
                <th className="px-4 py-2 font-normal">Entity</th>
                <th className="px-4 py-2 text-right font-normal">Signals</th>
                <th className="px-4 py-2 font-normal">Sumo AI verdict</th>
                <th className="px-4 py-2 text-right font-normal">Sumo confidence</th>
                <th className="px-4 py-2 font-normal">Review</th>
                <th className="px-4 py-2 text-right font-normal">Age</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr
                  key={i.id}
                  onClick={() => setOpenId(i.id)}
                  className={`cursor-pointer border-b border-zinc-900 hover:bg-zinc-900 ${openId === i.id ? "bg-zinc-900" : ""}`}
                >
                  <td className="px-4 py-3">
                    <div className="font-mono text-xs text-zinc-500">{i.readableId}</div>
                    <div className="text-zinc-200">{i.name}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <SeverityBadge s={i.severity} />
                      {i.recommendedSeverity && i.recommendedSeverity !== i.severity && (
                        <>
                          <span className="text-zinc-600" aria-label="Sumo AI recommends">→</span>
                          <SeverityBadge s={i.recommendedSeverity} />
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-mono text-xs">{i.entity.value}</div>
                    <div className="text-xs text-zinc-500">{i.entity.type}</div>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{i.signalCount}</td>
                  <td className="px-4 py-3">
                    <VerdictText v={i.verdict} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-400">
                    {i.confidence === null ? "–" : `${Math.round(i.confidence * 100)}%`}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {i.commentCount > 0 ? (
                      <span className="text-zinc-400">
                        {i.commentCount} comment{i.commentCount === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <span className="text-sky-300">Awaiting review</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums text-zinc-400">{ago(i.created, loadedAt)}</td>
                </tr>
              ))}
              {data && rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-zinc-500">
                    No insights match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </main>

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
    </div>
  );
}

function Kpi({ label, value, sub, accent }: { label: string; value: string | number; sub: string; accent?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 ${accent ? "border-sky-500/50 bg-sky-500/5" : "border-zinc-800 bg-zinc-900/40"}`}>
      <div className="text-xs text-zinc-400">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${accent ? "text-sky-200" : ""}`}>{value}</div>
      <div className="mt-1 text-[11px] text-zinc-500">{sub}</div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="mb-3 text-xs text-zinc-400">{title}</div>
      {children}
    </div>
  );
}

function Bars({ items }: { items: [string, number][] }) {
  const max = Math.max(1, ...items.map(([, n]) => n));
  return (
    <div className="space-y-2">
      {items.map(([label, n]) => (
        <div key={label} className="flex items-center gap-3 text-xs">
          <span className="w-24 text-zinc-400">{label}</span>
          <div className="h-2 flex-1 rounded bg-zinc-800">
            <div className="h-2 rounded bg-zinc-300" style={{ width: `${(n / max) * 100}%` }} />
          </div>
          <span className="w-4 text-right tabular-nums text-zinc-300">{n}</span>
        </div>
      ))}
    </div>
  );
}
