import { connection, type NextRequest } from "next/server";
import { containmentFor } from "@/lib/actions";
import { handle } from "@/lib/http";
import { getComments, getInsight, getTriage, insightUrl } from "@/lib/sumo";

/** One Insight: Sumo's record, its AI triage, and its comments. No model call. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/insights/[id]">) {
  await connection();
  const { id } = await ctx.params;
  return handle(async () => {
    const [insight, triage, comments] = await Promise.all([getInsight(id), getTriage(id), getComments(id)]);
    return {
      insight,
      triage,
      comments,
      sumoUrl: insightUrl(insight.readableId),
      containment: containmentFor(insight.entity, triage?.verdict),
    };
  });
}
