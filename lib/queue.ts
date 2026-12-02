/**
 * The read paths behind SOC Buddy's API, shared by the browser routes
 * (/api/insights/*) and the agent's service-token routes (/api/agent/*), so
 * both see exactly the same data.
 */
import "server-only";
import { containmentFor } from "./actions";
import { explainInsight, modelCallsToday, peekExplanation } from "./explain";
import { handoffNote } from "./handoff";
import { hosted, readOnly } from "./mode";
import { can, type User } from "./roles";
import { getComments, getInsight, getTriage, insightUrl, listInsights } from "./sumo";
import type { InsightDetail, Triage } from "./sumo";

/**
 * The containment SOC Buddy offers here. None in a read-only deployment, so
 * the UI, the summary and the agent all agree there's nothing to run.
 */
const offered = (insight: InsightDetail, triage: Triage | null) =>
  readOnly() ? [] : containmentFor(insight.entity, triage?.verdict);

/** The queue: Sumo's Insights, each with Sumo's own AI verdict and comment count. No model call. */
export async function loadQueue() {
  const insights = await listInsights();
  const [triages, comments] = await Promise.all([
    Promise.all(insights.map((i) => getTriage(i.id).catch(() => null))),
    Promise.all(insights.map((i) => getComments(i.id).catch(() => []))),
  ]);
  return {
    insights: insights.map((i, n) => ({
      ...i,
      verdict: triages[n]?.verdict ?? null,
      recommendedSeverity: triages[n]?.recommendedSeverity ?? null,
      commentCount: comments[n].length,
    })),
    modelCallsToday: modelCallsToday(),
    // Hosted: the counter is per instance, so the UI hides it.
    hosted: hosted(),
  };
}

/**
 * One Insight: Sumo's record, its AI triage, and its comments. No model call.
 * `containment` is what SOC Buddy offers for this Insight; canContain and
 * canComment say whether this user's role may use it (the routes check again).
 * The agent's service calls pass no user, so both are false for it.
 */
export async function loadInsight(id: string, user?: User) {
  const [insight, triage, comments] = await Promise.all([getInsight(id), getTriage(id), getComments(id)]);
  return {
    insight,
    triage,
    comments,
    sumoUrl: insightUrl(insight.readableId),
    containment: offered(insight, triage),
    canContain: user ? can(user, "contain") : false,
    canComment: user ? can(user, "comment") : false,
    readOnly: readOnly(),
  };
}

/** SOC Buddy summary of Sumo's triage (cached per triage). */
export async function summarize(id: string, regenerate = false) {
  const [insight, triage] = await Promise.all([getInsight(id), getTriage(id)]);
  // The only next steps the summary may recommend: what SOC Buddy offers.
  const options = [
    ...offered(insight, triage).map((o) => `${o.label}${o.target ? ` ${o.target}` : ""}`),
    "check the company context (user, asset, recent changes, threat intel)",
    ...(readOnly() ? [] : ["add a comment on the Insight in Sumo"]),
  ];
  return explainInsight(insight, triage, options, regenerate);
}

/** The cached summary only (null if the Insight hasn't been summarised yet). No model call. */
export async function cachedSummary(id: string) {
  const [insight, triage] = await Promise.all([getInsight(id), getTriage(id)]);
  return peekExplanation(insight, triage);
}

/** The same handoff note the review panel copies, with the cached summary. */
export async function draftHandoff(id: string) {
  const [detail, summary] = await Promise.all([loadInsight(id), summarize(id)]);
  return { note: handoffNote(detail.insight, detail, summary.text), summarySource: summary.source };
}
