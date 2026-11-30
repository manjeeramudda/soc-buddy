import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { loadInsight } from "@/lib/queue";
import { requireServiceToken } from "@/lib/service";

/** Agent (service token): one Insight with triage and comments, same data as /api/insights/[id]. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/agent/insights/[id]">) {
  await connection();
  const { id } = await ctx.params;
  return handle(async () => {
    requireServiceToken(req);
    return loadInsight(id);
  });
}
