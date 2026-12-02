import type { NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { summarize } from "@/lib/queue";
import { requireUser } from "@/lib/session";

/** SOC Buddy summary of Sumo's triage. Cached; {regenerate: true} forces a new call. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/explain">) {
  const { id } = await ctx.params;
  const { regenerate = false } = (await req.json().catch(() => ({}))) as { regenerate?: boolean };
  return handle(async () => {
    await requireUser();
    return summarize(id, regenerate === true);
  });
}
