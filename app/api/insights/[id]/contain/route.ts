import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";
import { ACTION_LABEL, containmentFor, type ContainmentType } from "@/lib/actions";
import { invokeLambda } from "@/lib/aws";
import { bad, handle } from "@/lib/http";
import { READ_ONLY_MESSAGE, readOnly } from "@/lib/mode";
import { can } from "@/lib/roles";
import { requireUser } from "@/lib/session";
import { addComment, getInsightNow, getTriageNow, HttpError } from "@/lib/sumo";

type ActionRecord = { id: string; type: string; target: string; at: string; replayed: boolean };

/**
 * Containment through the customer's soc-response Lambda, then an audit
 * comment on the Insight in Sumo.
 *
 * DECISION: the server re-checks the action against Sumo's current verdict
 * and the entity, so only the actions the UI offers can run. The idempotency
 * key is per Insight + action + target: clicking twice, or retrying, returns
 * the original action (replayed: true) instead of acting again.
 *
 * Only the responder role may contain. requestedBy and the audit comment name
 * the signed-in responder, taken from the session, never from the request.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/contain">) {
  const { id } = await ctx.params;
  const { type, target } = (await req.json().catch(() => ({}))) as { type?: ContainmentType; target?: string };
  return handle(async () => {
    // Checked before any Sumo or AWS call: neither a read-only deployment nor an
    // analyst without the responder role ever reaches soc-response.
    const user = await requireUser();
    if (readOnly()) throw new HttpError(403, READ_ONLY_MESSAGE);
    if (!can(user, "contain")) throw new HttpError(403, "Containment needs the responder role");
    // Uncached: the verdict that gates containment is Sumo's current one, not
    // the copy the review panel was drawn from.
    const [insight, triage] = await Promise.all([getInsightNow(id), getTriageNow(id)]);
    const option = containmentFor(insight.entity, triage?.verdict).find((o) => o.type === type);
    if (!option) {
      // The panel was drawn from an older verdict: refresh it for the next view.
      revalidateTag(`triage-${id}`, { expire: 0 });
      throw new HttpError(403, `${type} isn't offered for this Insight (Sumo's current verdict: ${triage?.verdict ?? "none"}). Reopen it to see what's offered now.`);
    }
    const finalTarget = option.target ?? target?.trim();
    if (!finalTarget || !/^[A-Za-z0-9 ._@:-]{1,64}$/.test(finalTarget)) throw bad(`${option.targetLabel} is required`);
    if (option.target && target && target !== option.target) throw bad("Target doesn't match the Insight's entity");

    const action = await invokeLambda<ActionRecord>("soc-response", {
      type: option.type,
      target: finalTarget,
      idempotencyKey: `${insight.readableId}:${option.type}:${finalTarget}`,
      requestedBy: user.analyst,
      runId: insight.readableId,
      detail: { insightId: insight.id, sumoVerdict: triage?.verdict ?? null },
    });

    let comment = null;
    let commentError: string | undefined;
    try {
      comment = await addComment(
        id,
        `[SOC Buddy] ${ACTION_LABEL[option.type]} on ${finalTarget} by ${user.analyst} via soc-response: action ${action.id}` +
          (action.replayed ? " (repeat request; original action returned, nothing re-run)" : "") +
          `. Sumo AI verdict at the time: ${triage?.verdict ?? "none"}.`,
      );
    } catch (err) {
      commentError = err instanceof Error ? err.message : String(err);
    }
    return { action, comment, commentError };
  });
}
