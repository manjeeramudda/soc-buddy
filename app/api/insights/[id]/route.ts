import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { loadInsight } from "@/lib/queue";

/** One Insight: Sumo's record, its AI triage, and its comments. No model call. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/insights/[id]">) {
  await connection();
  const { id } = await ctx.params;
  return handle(() => loadInsight(id));
}
