/**
 * The read paths behind SOC Buddy's API, shared by the browser routes
 * (/api/insights/*) and the agent's service-token routes (/api/agent/*), so
 * both see exactly the same data.
 */
import "server-only";
import { containmentFor } from "./actions";
import { explainInsight, modelCallsToday, peekExplanation } from "./explain";
import { handoffNote } from "./handoff";
import { getComments, getInsight, getTriage, insightUrl, listInsights } from "./sumo";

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
  };
}

/** One Insight: Sumo's record, its AI triage, and its comments. No model call. */
export async function loadInsight(id: string) {
  const [insight, triage, comments] = await Promise.all([getInsight(id), getTriage(id), getComments(id)]);
  return {
    insight,
    triage,
    comments,
    sumoUrl: insightUrl(insight.readableId),
    containment: containmentFor(insight.entity, triage?.verdict),
  };
}

/** SOC Buddy summary of Sumo's triage (cached per triage). */
export async function summarize(id: string, regenerate = false) {
  const [insight, triage] = await Promise.all([getInsight(id), getTriage(id)]);
  // The only next steps the summary may recommend: what SOC Buddy offers.
  const options = [
    ...containmentFor(insight.entity, triage?.verdict).map((o) => `${o.label}${o.target ? ` ${o.target}` : ""}`),
    "check the company context (user, asset, recent changes, threat intel)",
    "add a comment on the Insight in Sumo",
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
