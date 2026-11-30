import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { draftHandoff } from "@/lib/queue";
import { requireServiceToken } from "@/lib/service";

/** Agent (service token): the handoff note the review panel copies. A draft; nothing is posted. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/agent/insights/[id]/handoff">) {
  await connection();
  const { id } = await ctx.params;
  return handle(async () => {
    requireServiceToken(req);
    return draftHandoff(id);
  });
}
