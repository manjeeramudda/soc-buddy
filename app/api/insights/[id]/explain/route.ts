import type { NextRequest } from "next/server";
import { containmentFor } from "@/lib/actions";
import { explainInsight } from "@/lib/explain";
import { handle } from "@/lib/http";
import { getInsight, getTriage } from "@/lib/sumo";

/** SOC Buddy summary of Sumo's triage. Cached; {regenerate: true} forces a new call. */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/insights/[id]/explain">) {
  const { id } = await ctx.params;
  const { regenerate = false } = (await req.json().catch(() => ({}))) as { regenerate?: boolean };
  return handle(async () => {
    const [insight, triage] = await Promise.all([getInsight(id), getTriage(id)]);
    // The only next steps the summary may recommend: what SOC Buddy offers.
    const options = [
      ...containmentFor(insight.entity, triage?.verdict).map((o) => `${o.label}${o.target ? ` ${o.target}` : ""}`),
      "check the company context (user, asset, recent changes, threat intel)",
      "add a comment on the Insight in Sumo",
    ];
    return explainInsight(insight, triage, options, regenerate === true);
  });
}
