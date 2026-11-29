import type { NextRequest } from "next/server";
import { bad, handle } from "@/lib/http";
import { addComment } from "@/lib/sumo";

/** Add a comment to the Insight in Sumo. The only change SOC Buddy makes to an Insight. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/comments">) {
  const { id } = await ctx.params;
  const { body } = (await req.json().catch(() => ({}))) as { body?: unknown };
  return handle(async () => {
    if (typeof body !== "string" || !body.trim()) throw bad("Comment text is required");
    if (body.length > 4000) throw bad("Comment is too long (4000 characters max)");
    return addComment(id, body.trim());
  });
}
