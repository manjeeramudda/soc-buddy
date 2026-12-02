import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { loadInsight } from "@/lib/queue";
import { requireUser } from "@/lib/session";

/** One Insight: Sumo's record, its AI triage, and its comments, plus what this user may do. No model call. */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/insights/[id]">) {
  await connection();
  const { id } = await ctx.params;
  return handle(async () => loadInsight(id, await requireUser()));
}
