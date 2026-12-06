/**
 * Tier 1 tools: read-only. Lookups, enrichment, correlation, severity and
 * verdict facts, and drafts (summary, handoff note). None of them changes
 * anything in Sumo or AWS; there is deliberately no comment, close, assign
 * or contain tool in this part.
 *
 * Every result that carries data-source content is wrapped by `wrap()` so
 * the model sees it as untrusted data.
 */
import { tool } from "ai";
import { z } from "zod";
import { app, resolveInsightId, type InsightDetail, type QueueRow } from "./app-client.ts";
import { wrap } from "./untrusted.ts";

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const VERDICT_RANK: Record<string, number> = { MALICIOUS: 3, SUSPICIOUS: 2, INCONCLUSIVE: 1 };
const sev = (s: string | null | undefined) => SEVERITY_RANK[s ?? ""] ?? 0;

/** No comments, and we know that because Sumo answered. */
const awaitingReview = (r: QueueRow) => !r.commentsUnavailable && r.commentCount === 0;

/**
 * The queue's own order (awaiting review first, then the severity Sumo's AI
 * recommends, then newest), with Sumo's verdict as a tie-breaker. Computed
 * here, not by the model, so "most urgent" is the same answer every time.
 */
export function byUrgency(a: QueueRow, b: QueueRow) {
  return (
    Number(!awaitingReview(a)) - Number(!awaitingReview(b)) ||
    sev(b.recommendedSeverity ?? b.severity) - sev(a.recommendedSeverity ?? a.severity) ||
    (VERDICT_RANK[b.verdict ?? ""] ?? 0) - (VERDICT_RANK[a.verdict ?? ""] ?? 0) ||
    (b.confidence ?? 0) - (a.confidence ?? 0) ||
    b.created.localeCompare(a.created)
  );
}

const compactRow = (r: QueueRow, rank?: number) => ({
  ...(rank !== undefined ? { urgencyRank: rank } : {}),
  id: r.readableId,
  name: r.name,
  entity: `${r.entity.type} ${r.entity.value}`,
  severity: r.recommendedSeverity && r.recommendedSeverity !== r.severity ? `${r.recommendedSeverity} (Sumo AI, was ${r.severity})` : r.severity,
  sumoVerdict: r.triageUnavailable ? "unknown (Sumo didn't answer; not the same as not triaged)" : (r.verdict ?? "not triaged"),
  confidence: r.confidence,
  status: r.status,
  reviewed: r.commentsUnavailable ? "unknown (Sumo didn't answer)" : r.commentCount > 0,
  created: r.created,
  signals: r.signalCount,
});

/** Every user, host and IP an Insight touches: its entity plus what its signals' records name. */
function observables(d: InsightDetail) {
  const i = d.insight;
  const set = new Set<string>([i.entity.value.toLowerCase()]);
  for (const s of i.signals) for (const v of [...s.users, ...s.hosts, ...s.ips]) set.add(v.toLowerCase());
  return set;
}

const insightRef = z
  .string()
  .min(1)
  .max(80)
  .describe('Insight readable ID such as "INSIGHT-12" (from listInsights), or its Sumo ID');

export const tools = {
  listInsights: tool({
    description:
      "List Insights in the SOC Buddy queue, most urgent first (awaiting review, then Sumo AI's recommended severity, verdict, confidence, newest). Use this to find the most urgent Insight or to resolve an ID.",
    inputSchema: z.object({
      filter: z.enum(["awaiting_review", "reviewed", "all"]).default("awaiting_review"),
      limit: z.coerce.number().int().min(1).max(25).default(10),
    }),
    execute: async ({ filter, limit }) => {
      const rows = (await app.queue())
        .filter((r) => filter === "all" || (filter === "reviewed" ? r.commentCount > 0 : awaitingReview(r)))
        .toSorted(byUrgency);
      return { total: rows.length, ...wrap(rows.slice(0, limit).map((r, n) => compactRow(r, n + 1))) };
    },
  }),

  getInsight: tool({
    description:
      "Get one Insight in full: Sumo AI SOC Analyst verdict, recommended severity, key evidence with root cause, signals timeline (with the users, hosts and IPs in each signal), MITRE tags and comments.",
    inputSchema: z.object({ insightId: insightRef }),
    execute: async ({ insightId }) => {
      const d = await app.insight(await resolveInsightId(insightId));
      const i = d.insight;
      return wrap({
        id: i.readableId,
        name: i.name,
        entity: i.entity,
        severity: i.severity,
        status: i.status,
        confidence: i.confidence,
        created: i.created,
        sumoSummary: i.summary,
        mitre: i.mitre,
        sumoTriage: d.triage
          ? {
              verdict: d.triage.verdict,
              recommendedSeverity: d.triage.recommendedSeverity,
              keyEvidence: d.triage.keyEvidence.map((e) => ({
                title: e.title,
                reasoning: e.reasoning,
                rootCauses: e.signals.map((s) => ({ signal: s.title, verdict: s.verdict, rootCause: s.rootCause })),
              })),
            }
          : "Sumo has not triaged this Insight",
        signals: i.signals.map((s) => ({ time: s.time, name: s.name, stage: s.stage, severity: s.severity, summary: s.summary, recordDetails: s.details, users: s.users, hosts: s.hosts, ips: s.ips })),
        comments: d.comments.map((c) => ({ author: c.author, time: c.time, body: c.body })),
        actionsTheAnalystCanTakeInSocBuddy: d.containment.map((c) => `${c.label}${c.target ? ` ${c.target}` : ""}`),
        sumoUrl: d.sumoUrl,
      });
    },
  }),

  getEntityActivity: tool({
    description:
      "Everything SOC Buddy's queue shows for one user, host or IP: every Insight and signal that names it, oldest first. Use for questions like \"what has jchen been doing?\".",
    inputSchema: z.object({
      entity: z.string().min(1).max(128).describe("A username, hostname or IP exactly as it appears in Insights"),
    }),
    execute: async ({ entity }) => {
      const needle = entity.trim().toLowerCase();
      const rows = await app.queue();
      const details = await Promise.all(rows.map((r) => app.insight(r.id).catch(() => null)));
      const insights: unknown[] = [];
      const signals: { time: string; insight: string; name: string; stage: string; severity: number; summary: string; recordDetails: string[] }[] = [];
      details.forEach((d, n) => {
        if (!d) return;
        const asEntity = d.insight.entity.value.toLowerCase() === needle;
        const hits = d.insight.signals.filter((s) => [...s.users, ...s.hosts, ...s.ips].some((v) => v.toLowerCase() === needle));
        if (!asEntity && !hits.length) return;
        insights.push({ ...compactRow(rows[n]), matchedAs: asEntity ? "Insight entity" : "named in signals" });
        for (const s of hits) signals.push({ time: s.time, insight: d.insight.readableId, name: s.name, stage: s.stage, severity: s.severity, summary: s.summary, recordDetails: s.details });
      });
      signals.sort((a, b) => a.time.localeCompare(b.time));
      return {
        insightsFound: insights.length,
        signalsFound: signals.length,
        ...wrap({ entity, insights, signals }),
      };
    },
  }),

  lookupCompanyContext: tool({
    description:
      "Company context Sumo doesn't have, from the customer's read-only soc-enrichment service: user (role, department, travel, manager), asset (criticality, owner), changes (approved change tickets affecting an entity) or intel (threat-intel verdict for an IP or domain).",
    inputSchema: z.object({
      kind: z.enum(["user", "asset", "changes", "intel"]),
      value: z.string().regex(/^[A-Za-z0-9._@:-]{1,128}$/, "a plain user, host, IP or domain"),
    }),
    execute: async ({ kind, value }) => wrap({ kind, value, result: await app.context(kind, value) }),
  }),

  correlateInsights: tool({
    description:
      "Find other Insights related to one Insight: those sharing its entity, or any user, host or IP named in its signals. Returns what is shared, so you can judge whether they are one campaign.",
    inputSchema: z.object({ insightId: insightRef }),
    execute: async ({ insightId }) => {
      const id = await resolveInsightId(insightId);
      const [base, rows] = await Promise.all([app.insight(id), app.queue()]);
      const mine = observables(base);
      const others = await Promise.all(rows.filter((r) => r.id !== id).map((r) => app.insight(r.id).then((d) => ({ r, d })).catch(() => null)));
      const related = others
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .map(({ r, d }) => ({ r, d, shared: [...observables(d)].filter((v) => mine.has(v)) }))
        .filter((x) => x.shared.length > 0)
        .sort((a, b) => b.shared.length - a.shared.length || byUrgency(a.r, b.r))
        .map(({ r, d, shared }) => ({
          ...compactRow(r),
          shared,
          mitre: d.insight.mitre,
          firstSignal: d.insight.signals[0]?.time,
          lastSignal: d.insight.signals.at(-1)?.time,
        }));
      return {
        relatedCount: related.length,
        ...wrap({
          insight: base.insight.readableId,
          observables: [...mine],
          window: { first: base.insight.signals[0]?.time, last: base.insight.signals.at(-1)?.time },
          related,
        }),
      };
    },
  }),

  assessSeverity: tool({
    description:
      "Facts for reasoning about an Insight's severity and verdict: original vs Sumo AI recommended severity and the direction of change, verdict and confidence, the evidence Sumo cites, signal severities and attack stages, MITRE tags, and whether SOC Buddy offers containment. Use before explaining why severity changed or whether the verdict holds.",
    inputSchema: z.object({ insightId: insightRef }),
    execute: async ({ insightId }) => {
      const d = await app.insight(await resolveInsightId(insightId));
      const i = d.insight;
      const t = d.triage;
      const rec = t?.recommendedSeverity ?? null;
      const change = !rec || rec === i.severity ? "unchanged" : sev(rec) > sev(i.severity) ? "raised" : "lowered";
      const stages = [...new Set(i.signals.map((s) => s.stage))];
      return {
        // Computed facts (trusted): derived by code, not taken from alert text.
        severityChange: { original: i.severity, sumoRecommended: rec, change },
        signalSeverity: { max: Math.max(0, ...i.signals.map((s) => s.severity)), count: i.signals.length },
        attackStages: stages,
        containmentOffered: d.containment.length > 0,
        ...wrap({
          id: i.readableId,
          verdict: t?.verdict ?? "not triaged",
          confidence: i.confidence,
          evidenceSumoCites: t?.keyEvidence.map((e) => ({ title: e.title, reasoning: e.reasoning })) ?? [],
          signalVerdicts: t?.keyEvidence.flatMap((e) => e.signals.map((s) => ({ signal: s.title, verdict: s.verdict }))) ?? [],
          mitre: i.mitre,
        }),
      };
    },
  }),

  getSummary: tool({
    description:
      "SOC Buddy's existing plain-English summary of an Insight (the same cached summary the review panel shows). Cheap: reuses the cache.",
    inputSchema: z.object({ insightId: insightRef }),
    execute: async ({ insightId }) => {
      const s = await app.summary(await resolveInsightId(insightId));
      if (!s) return { source: "none", note: "No summary available" };
      return { source: s.source === "model" ? `SOC Buddy summary (${s.model}${s.cached ? ", cached" : ""})` : "Sumo's own summary (model unavailable)", ...wrap(s.text) };
    },
  }),

  draftHandoffNote: tool({
    description:
      "Draft the shift handoff note for an Insight, built by SOC Buddy's existing handoff generator (verdict, summary, key evidence, actions taken, Sumo link). Return it to the analyst as a draft; it is not sent anywhere.",
    inputSchema: z.object({ insightId: insightRef }),
    execute: async ({ insightId }) => {
      const h = await app.handoff(await resolveInsightId(insightId));
      return { note: "Draft only. Show it to the analyst verbatim; nothing was posted.", ...wrap(h.note) };
    },
  }),
};

export type AgentTools = typeof tools;
