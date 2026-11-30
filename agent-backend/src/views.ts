/**
 * View tools: the agent's generative UI. Each returns structured data that
 * SOC Buddy's chat panel renders as a component (triage card, attack
 * timeline, entity/IOC table), built by code from the app API, not written
 * by the model. The model only chooses the view and its filters, and gets
 * a compact, delimited copy of the data back (toModelOutput) to talk about.
 *
 * Still Tier 1: read-only.
 */
import { tool } from "ai";
import { z } from "zod";
import { app, resolveInsightId, type InsightDetail, type QueueRow } from "./app-client.ts";
import { findInjection, wrap } from "./untrusted.ts";

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
const sev = (s: string | null | undefined) => SEVERITY_RANK[s ?? ""] ?? 0;

/** Sumo returns some timestamps without a zone; they're UTC. */
const ms = (iso: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);

const insightRef = z.string().min(1).max(80).describe('Insight readable ID such as "INSIGHT-12"');

/** Tell the model what the analyst now sees, with the data delimited as untrusted. */
function modelView(kind: string, data: unknown) {
  const w = wrap(data);
  return {
    type: "text" as const,
    value:
      `The analyst now sees this ${kind} in the chat (rendered by SOC Buddy from the data below). ` +
      "Add at most 2-3 sentences of interpretation; don't repeat the data as a list." +
      (w.injectionWarning ? `\n${w.injectionWarning}` : "") +
      `\n${w.untrusted}`,
  };
}

/** Insights to draw from: the given one, or every Insight naming `entity`. */
async function source(insightId?: string, entity?: string): Promise<{ details: InsightDetail[]; rows: QueueRow[] }> {
  const rows = await app.queue();
  if (insightId) {
    const id = await resolveInsightId(insightId);
    return { details: [await app.insight(id)], rows };
  }
  const all = await Promise.all(rows.map((r) => app.insight(r.id).catch(() => null)));
  const needle = entity?.trim().toLowerCase();
  const details = all.filter((d): d is InsightDetail => {
    if (!d) return false;
    if (!needle) return true;
    if (d.insight.entity.value.toLowerCase() === needle) return true;
    return d.insight.signals.some((s) => [...s.users, ...s.hosts, ...s.ips].some((v) => v.toLowerCase() === needle));
  });
  return { details, rows };
}

// ── Triage card ─────────────────────────────────────────────────────────────

export type TriageView = {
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
  /** Instruction-like text found in this Insight's alert data (possible prompt injection). */
  injection: string[];
  sumoUrl: string;
};

// ── Timeline ────────────────────────────────────────────────────────────────

export type TimelineEvent = {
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
};

export type TimelineView = {
  kind: "timeline";
  title: string;
  insights: string[];
  filters: string[];
  window: { from: string | null; to: string | null };
  totalEvents: number;
  events: TimelineEvent[];
  mitre: string[];
};

// ── Entity / IOC table ──────────────────────────────────────────────────────

export type EntityRow = {
  value: string;
  type: "user" | "host" | "ip";
  role: "Insight entity" | "in signals";
  insights: string[];
  signals: number;
  firstSeen: string | null;
  lastSeen: string | null;
  context: string | null;
  risk: "high" | "medium" | "low" | null;
};

export type EntityView = { kind: "entities"; title: string; insights: string[]; rows: EntityRow[] };

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** One readable line from a soc-enrichment result, plus a risk hint for the table. */
function contextLine(type: EntityRow["type"], r: Record<string, unknown> | null): { context: string | null; risk: EntityRow["risk"] } {
  if (!r || r.found === false) return { context: type === "ip" ? "no threat intel" : "not in the directory", risk: null };
  if (type === "user") {
    const parts = [str(r.title), str(r.department), r.privileged === true ? "privileged" : null, str(r.location)].filter(Boolean);
    return { context: parts.join(" · ") || null, risk: r.privileged === true ? "medium" : null };
  }
  if (type === "host") {
    const crit = str(r.criticality);
    const parts = [crit && `criticality ${crit}`, str(r.owner) && `owner ${r.owner}`, str(r.os)].filter(Boolean);
    return { context: parts.join(" · ") || null, risk: crit?.toLowerCase() === "high" || crit?.toLowerCase() === "critical" ? "high" : null };
  }
  const verdict = str(r.verdict);
  const parts = [verdict && `intel: ${verdict}`, str(r.category), str(r.source)].filter(Boolean);
  const v = verdict?.toLowerCase() ?? "";
  return { context: parts.join(" · ") || null, risk: /malicious|bad|c2/.test(v) ? "high" : /suspicious/.test(v) ? "medium" : null };
}

export const viewTools = {
  showTriageCard: tool({
    description:
      "Show the analyst a triage card for one Insight: Sumo AI verdict, confidence, original vs recommended severity, key evidence with reasoning, root causes. Use for \"why is this critical?\", \"is it malicious?\", \"how confident is Sumo?\". Put your own 1-2 sentence answer in `assessment`.",
    inputSchema: z.object({
      insightId: insightRef,
      assessment: z.string().max(600).optional().describe("Your 1-2 sentence answer to the analyst's question, based on the evidence"),
    }),
    execute: async ({ insightId, assessment }): Promise<TriageView> => {
      const d = await app.insight(await resolveInsightId(insightId));
      const i = d.insight;
      const t = d.triage;
      const rec = t?.recommendedSeverity ?? null;
      return {
        kind: "triage",
        insight: { id: i.readableId, name: i.name, entity: i.entity, status: i.status, created: i.created },
        verdict: t?.verdict ?? null,
        confidence: i.confidence,
        severity: { original: i.severity, recommended: rec, change: !rec || rec === i.severity ? "unchanged" : sev(rec) > sev(i.severity) ? "raised" : "lowered" },
        evidence: (t?.keyEvidence ?? []).map((e) => ({ title: e.title, reasoning: e.reasoning })),
        rootCauses: (t?.keyEvidence ?? []).flatMap((e) => e.signals.map((s) => ({ signal: s.title, verdict: s.verdict, rootCause: s.rootCause }))),
        stages: [...new Set(i.signals.map((s) => s.stage))],
        mitre: i.mitre,
        signalCount: i.signals.length,
        assessment: assessment?.trim() || null,
        injection: findInjection(
          [i.name, i.summary, ...i.signals.flatMap((s) => [s.name, s.summary, ...(s.details ?? [])]), ...(t?.keyEvidence ?? []).map((e) => e.reasoning)].join("\n"),
        ),
        sumoUrl: d.sumoUrl,
      };
    },
    toModelOutput: ({ output }) =>
      modelView("triage card", {
        id: output.insight.id,
        verdict: output.verdict,
        confidence: output.confidence,
        severity: output.severity,
        evidence: output.evidence.map((e) => e.title),
        instructionLikeTextInAlertData: output.injection,
      }),
  }),

  showAttackTimeline: tool({
    description:
      "Show the analyst an attack timeline (signals in time order with stage, entities and detail) for one Insight, or across every Insight naming an entity. Use for \"build the attack timeline\". For follow-ups that narrow it (\"only the last 6 hours\", \"just credential access\"), call it again with lastHours / stage / entity.",
    inputSchema: z.object({
      insightId: insightRef.optional(),
      entity: z.string().max(128).optional().describe("A user, host or IP: timeline across all Insights naming it"),
      lastMinutes: z.coerce.number().positive().max(43200).optional().describe("Keep only the last N minutes of this activity, counted back from its most recent event"),
      lastHours: z.coerce.number().positive().max(720).optional().describe("Keep only the last N hours of this activity, counted back from its most recent event"),
      stage: z.string().max(60).optional().describe('Keep one attack stage, e.g. "Initial Access"'),
    }),
    // A duration the analyst typed ("last 5 minutes"), parsed by code, wins
    // over the model's own unit conversion.
    contextSchema: z.object({ requestedMinutes: z.number().nullable() }),
    execute: async ({ insightId, entity, lastMinutes, lastHours, stage }, { context }): Promise<TimelineView> => {
      if (!insightId && !entity) throw new Error("Give an insightId or an entity");
      const { details } = await source(insightId, entity);
      const needle = entity?.trim().toLowerCase();
      let events: TimelineEvent[] = details.flatMap((d) =>
        d.insight.signals
          .filter((s) => !needle || insightId || d.insight.entity.value.toLowerCase() === needle || [...s.users, ...s.hosts, ...s.ips].some((v) => v.toLowerCase() === needle))
          .map((s) => ({
            time: s.time,
            insight: d.insight.readableId,
            stage: s.stage,
            name: s.name,
            severity: s.severity,
            summary: s.summary,
            details: s.details ?? [],
            users: s.users,
            hosts: s.hosts,
            ips: s.ips,
          })),
      );
      events.sort((a, b) => ms(a.time) - ms(b.time));
      const total = events.length;
      const filters: string[] = [];
      const minutes = context?.requestedMinutes ?? lastMinutes ?? (lastHours ? lastHours * 60 : null);
      if (minutes && events.length) {
        const end = ms(events.at(-1)!.time);
        events = events.filter((e) => ms(e.time) >= end - minutes * 60_000);
        filters.push(`last ${minutes % 1440 === 0 ? `${minutes / 1440} d` : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`} of activity`);
      }
      if (stage) {
        const st = stage.toLowerCase();
        events = events.filter((e) => e.stage.toLowerCase().includes(st));
        filters.push(`stage: ${stage}`);
      }
      if (entity && !insightId) filters.push(`entity: ${entity}`);
      return {
        kind: "timeline",
        title: insightId ? `Attack timeline · ${details[0]?.insight.readableId}` : `Activity of ${entity}`,
        insights: details.map((d) => d.insight.readableId),
        filters,
        window: { from: events[0]?.time ?? null, to: events.at(-1)?.time ?? null },
        totalEvents: total,
        events,
        mitre: [...new Set(details.flatMap((d) => d.insight.mitre))],
      };
    },
    toModelOutput: ({ output }) =>
      modelView("attack timeline", {
        title: output.title,
        filters: output.filters,
        shown: output.events.length,
        total: output.totalEvents,
        events: output.events.map((e) => `${e.time} ${e.insight} ${e.stage}: ${e.name}${e.details[0] ? ` (${e.details[0].slice(0, 160)})` : ""}`),
      }),
  }),

  showEntityTable: tool({
    description:
      "Show the analyst a table of the entities and IOCs (users, hosts, IPs) in one Insight, or across Insights naming an entity, with first/last seen, signal counts and company context or threat intel.",
    inputSchema: z.object({
      insightId: insightRef.optional(),
      entity: z.string().max(128).optional(),
      type: z.enum(["user", "host", "ip"]).optional().describe("Only this kind of entity"),
    }),
    execute: async ({ insightId, entity, type }): Promise<EntityView> => {
      if (!insightId && !entity) throw new Error("Give an insightId or an entity");
      const { details } = await source(insightId, entity);
      const rows = new Map<string, EntityRow & { times: number[] }>();
      const add = (value: string, t: EntityRow["type"], insight: string, time: string | null, isEntity: boolean) => {
        const key = `${t}:${value.toLowerCase()}`;
        const r = rows.get(key) ?? { value, type: t, role: "in signals" as EntityRow["role"], insights: [], signals: 0, firstSeen: null, lastSeen: null, context: null, risk: null, times: [] };
        if (isEntity) r.role = "Insight entity";
        if (!r.insights.includes(insight)) r.insights.push(insight);
        if (time) {
          r.signals++;
          r.times.push(ms(time));
        }
        rows.set(key, r);
      };
      for (const d of details) {
        const i = d.insight;
        const et = i.entity.type.includes("host") ? "host" : i.entity.type.includes("ip") ? "ip" : "user";
        add(i.entity.value, et, i.readableId, null, true);
        for (const s of i.signals) {
          for (const u of s.users) add(u, "user", i.readableId, s.time, u.toLowerCase() === i.entity.value.toLowerCase());
          for (const h of s.hosts) add(h, "host", i.readableId, s.time, h.toLowerCase() === i.entity.value.toLowerCase());
          for (const ip of s.ips) add(ip, "ip", i.readableId, s.time, false);
        }
      }
      let list = [...rows.values()].filter((r) => !type || r.type === type).slice(0, 30);
      // Company context / threat intel per row (read-only lookups, cached by the client).
      const kinds = { user: "user", host: "asset", ip: "intel" } as const;
      list = await Promise.all(
        list.map(async (r) => {
          const res = await app.context(kinds[r.type], r.value).catch(() => null);
          const { context, risk } = contextLine(r.type, res);
          const t = r.times.sort((a, b) => a - b);
          return { ...r, context, risk, firstSeen: t.length ? new Date(t[0]).toISOString() : null, lastSeen: t.length ? new Date(t.at(-1)!).toISOString() : null };
        }),
      );
      const order = { "Insight entity": 0, "in signals": 1 };
      return {
        kind: "entities",
        title: insightId ? `Entities and IOCs · ${details[0]?.insight.readableId}` : `Entities around ${entity}`,
        insights: details.map((d) => d.insight.readableId),
        rows: list
          .sort((a, b) => order[a.role] - order[b.role] || b.signals - a.signals)
          .map(({ times, ...r }) => (void times, r)),
      };
    },
    toModelOutput: ({ output }) =>
      modelView("entity table", output.rows.map((r) => `${r.type} ${r.value} (${r.role}, ${r.signals} signals${r.context ? `, ${r.context}` : ""})`)),
  }),
};

export const VIEW_TOOLS = Object.keys(viewTools) as (keyof typeof viewTools)[];
