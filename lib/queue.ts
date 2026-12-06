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

/**
 * How many Insights the queue looks up at once (two Sumo calls each: triage
 * and comments). Sumo has no batch endpoint for either, so an uncached queue
 * of 25 used to send 50 calls in one burst and Sumo rate-limited some of them.
 */
const QUEUE_CONCURRENCY = 6;

/** Runs `fn` over `items`, at most `limit` at a time, keeping the order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const n = next++;
      out[n] = await fn(items[n]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * The queue: Sumo's Insights, each with Sumo's own AI verdict and comment count. No model call.
 *
 * DECISION: a lookup Sumo didn't answer is reported as unavailable, never as
 * "not triaged" or "no comments". Hiding the failure made the same queue
 * show different verdict counts on different loads and platforms.
 */
export async function loadQueue() {
  const insights = await listInsights();
  const looked = await mapLimit(insights, QUEUE_CONCURRENCY, async (i) => {
    const [triage, comments] = await Promise.all([
      getTriage(i.id).then((t) => ({ ok: true as const, t }), () => ({ ok: false as const, t: null })),
      getComments(i.id).then((c) => ({ ok: true as const, c }), () => ({ ok: false as const, c: [] })),
    ]);
    return { triage, comments };
  });
  const failed = looked.filter((l) => !l.triage.ok || !l.comments.ok).length;
  if (failed) console.warn(`[soc-buddy] queue: Sumo didn't answer for ${failed} of ${insights.length} Insights`);
  return {
    insights: insights.map((i, n) => {
      const { triage, comments } = looked[n];
      return {
        ...i,
        verdict: triage.t?.verdict ?? null,
        recommendedSeverity: triage.t?.recommendedSeverity ?? null,
        triageUnavailable: !triage.ok,
        commentCount: comments.c.length,
        commentsUnavailable: !comments.ok,
      };
    }),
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
