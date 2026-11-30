/**
 * Insight scope. When the analyst asks "about this Insight", the browser
 * sends only its ID; the app checks access and passes the verified ID in a
 * header. Here the backend loads the Insight through the app API (entities,
 * signals, timeline, Sumo triage, the cached SOC Buddy summary) and puts it
 * in the agent's instructions, delimited as untrusted data, so the analyst
 * never pastes context.
 */
import type { UIMessage } from "ai";
import { app } from "./app-client.ts";
import { wrap } from "./untrusted.ts";
import { VIEW_TOOLS } from "./views.ts";

export type Scope = { id: string; readableId: string };

export async function loadScopeContext(scope: Scope): Promise<{ text: string; summarySource: string }> {
  const [d, summary] = await Promise.all([app.insight(scope.id), app.summary(scope.id, true).catch(() => null)]);
  const i = d.insight;
  const data = {
    id: i.readableId,
    name: i.name,
    entity: i.entity,
    severity: i.severity,
    sumoRecommendedSeverity: d.triage?.recommendedSeverity ?? null,
    sumoVerdict: d.triage?.verdict ?? "not triaged",
    confidence: i.confidence,
    status: i.status,
    created: i.created,
    sumoSummary: i.summary,
    socBuddySummary: summary?.text ?? null,
    keyEvidence: d.triage?.keyEvidence.map((e) => ({ title: e.title, reasoning: e.reasoning })) ?? [],
    signals: i.signals.map((s) => ({ time: s.time, stage: s.stage, name: s.name, severity: s.severity, users: s.users, hosts: s.hosts, ips: s.ips, recordDetails: s.details })),
    mitre: i.mitre,
    actionsTheAnalystCanTakeInSocBuddy: d.containment.map((c) => `${c.label}${c.target ? ` ${c.target}` : ""}`),
  };
  const w = wrap(data);
  return {
    text:
      `\n\nThis conversation is scoped to ${i.readableId} ("${i.name}", ${i.entity.type} ${i.entity.value}). ` +
      `"This Insight", "this one", "it" mean ${i.readableId}; use that ID in tool calls. Its data, loaded by SOC Buddy, is below.` +
      (w.injectionWarning ? `\n${w.injectionWarning}` : "") +
      `\n${w.untrusted}`,
    summarySource: summary ? "cached summary" : "no cached summary",
  };
}

const textOf = (m: UIMessage | undefined) => m?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").trim() ?? "";

/** The view tool the assistant used most recently in this thread, if any. */
function lastView(messages: UIMessage[]): string | null {
  for (let n = messages.length - 1; n >= 0; n--) {
    const m = messages[n];
    if (m.role !== "assistant") continue;
    for (let k = m.parts.length - 1; k >= 0; k--) {
      const t = m.parts[k].type;
      if (t.startsWith("tool-") && VIEW_TOOLS.includes(t.slice(5) as never)) return t.slice(5);
    }
  }
  return null;
}

/**
 * Which view, if any, this turn should open with. Small local models often
 * answer in prose when a view would serve better, so obvious requests are
 * routed to the matching view on the first step; the model still writes the
 * tool's arguments (e.g. lastHours: 6) and the follow-up text.
 */
export function routeView(messages: UIMessage[], scoped: boolean): string | null {
  const q = textOf(messages.filter((m) => m.role === "user").at(-1)).toLowerCase();
  if (!q) return null;
  const previous = lastView(messages.slice(0, -1));
  if (previous && /\b(only|just|narrow|filter|zoom|last \d+\s*(h|hrs?|hours?|m|mins?|minutes?|days?)|since|before|after|exclude|hide)\b/.test(q)) {
    return previous;
  }
  if (/\b(timeline|chronolog\w*|sequence of events|attack story|attack chain|kill chain)\b/.test(q)) return "showAttackTimeline";
  if (/\b(entit(y|ies)|iocs?|indicators?|observables)\b/.test(q)) return "showEntityTable";
  if (scoped && /\b(why|critical|severity|verdict|triage|confiden\w*|malicious|how bad|is it real|true positive|false positive)\b/.test(q)) {
    return "showTriageCard";
  }
  return null;
}

/** "last 5 minutes" / "past 6 hours" / "last 2 days" in the analyst's latest message, in minutes. */
export function requestedWindow(messages: UIMessage[]): number | null {
  const q = textOf(messages.filter((m) => m.role === "user").at(-1)).toLowerCase();
  const m = q.match(/\b(?:last|past|previous|final)\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2][0];
  return Math.round(unit === "d" ? n * 1440 : unit === "h" ? n * 60 : n);
}
