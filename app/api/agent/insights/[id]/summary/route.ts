import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { cachedSummary, summarize } from "@/lib/queue";
import { requireServiceToken } from "@/lib/service";

/**
 * Agent (service token): the SOC Buddy summary. Never regenerates.
 * {cachedOnly: true} returns the cached summary or null without a model call.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/agent/insights/[id]/summary">) {
  const { id } = await ctx.params;
  const { cachedOnly = false } = (await req.json().catch(() => ({}))) as { cachedOnly?: boolean };
  return handle(async () => {
    requireServiceToken(req);
    return cachedOnly === true ? cachedSummary(id) : summarize(id, false);
  });
}
