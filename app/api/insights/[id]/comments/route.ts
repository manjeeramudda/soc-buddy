import type { NextRequest } from "next/server";
import { bad, handle } from "@/lib/http";
import { READ_ONLY_MESSAGE, readOnly } from "@/lib/mode";
import { can } from "@/lib/roles";
import { requireUser } from "@/lib/session";
import { addComment, HttpError } from "@/lib/sumo";

/**
 * Add a comment to the Insight in Sumo. The only change SOC Buddy makes to an
 * Insight. Sumo records the API key as the author, so the comment names the
 * signed-in analyst.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/comments">) {
  const { id } = await ctx.params;
  const { body } = (await req.json().catch(() => ({}))) as { body?: unknown };
  return handle(async () => {
    const user = await requireUser();
    if (readOnly()) throw new HttpError(403, READ_ONLY_MESSAGE);
    if (!can(user, "comment")) throw new HttpError(403, "Commenting needs the analyst or responder role");
    if (typeof body !== "string" || !body.trim()) throw bad("Comment text is required");
    if (body.length > 4000) throw bad("Comment is too long (4000 characters max)");
    return addComment(id, `${body.trim()}\n\n(by ${user.analyst} via SOC Buddy)`);
  });
}
