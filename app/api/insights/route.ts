import { connection } from "next/server";
import { modelCallsToday } from "@/lib/explain";
import { handle } from "@/lib/http";
import { getComments, getTriage, listInsights } from "@/lib/sumo";

/** The queue: Sumo's Insights, each with Sumo's own AI verdict and comment count. No model call. */
export async function GET() {
  await connection(); // always request-time: never call Sumo during a build
  return handle(async () => {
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
  });
}
