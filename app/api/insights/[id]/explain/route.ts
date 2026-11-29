import type { NextRequest } from "next/server";
import { explainInsight } from "@/lib/explain";
import { handle } from "@/lib/http";
import { getInsight, getTriage } from "@/lib/sumo";

/** Plain-English rewrite of Sumo's triage. Cached; {regenerate: true} forces a new call. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/explain">) {
  const { id } = await ctx.params;
  const { regenerate = false } = (await req.json().catch(() => ({}))) as { regenerate?: boolean };
  return handle(async () => {
    const [insight, triage] = await Promise.all([getInsight(id), getTriage(id)]);
    return explainInsight(insight, triage, regenerate === true);
  });
}
