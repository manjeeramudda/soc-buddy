import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { summarize } from "@/lib/queue";
import { requireServiceToken } from "@/lib/service";

/** Agent (service token): the cached SOC Buddy summary. Never regenerates. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/agent/insights/[id]/summary">) {
  const { id } = await ctx.params;
  return handle(async () => {
    requireServiceToken(req);
    return summarize(id, false);
  });
}
