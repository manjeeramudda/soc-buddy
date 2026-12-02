import type { NextRequest } from "next/server";
import { agentError, backendHeaders, backendUrl, unreachable } from "@/lib/agent-backend";
import { accessibleInsight, validInsightRef, type InsightRef } from "@/lib/access";
import { requireUser } from "@/lib/session";
import { HttpError } from "@/lib/sumo";

/**
 * The browser's only door to the agent. Checks the analyst's session, then
 * forwards the chat turn to the agent backend with the service token and
 * streams the answer straight back.
 */
export async function POST(req: NextRequest) {
  // Every request needs a signed-in user (Auth0, or the silent session on a laptop).
  let session;
  try {
    session = await requireUser();
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    return agentError(status, status === 401 ? "signed_out" : "auth_error", (err as Error).message, false);
  }

  const body = await req.text();
  if (body.length > 512 * 1024) return agentError(413, "too_large", "This conversation is too long. Start a new one.", false);

  // Insight scope: the browser sends only an ID. Check the analyst can access
  // that Insight, then pass the verified IDs to the agent in headers; the
  // agent loads the Insight itself through the app API.
  let parsed: { insightId?: unknown };
  try {
    parsed = JSON.parse(body) as { insightId?: unknown };
  } catch {
    return agentError(400, "bad_request", "Invalid request.", false);
  }
  let scope: InsightRef | null = null;
  if (parsed.insightId !== undefined && parsed.insightId !== null) {
    if (!validInsightRef(parsed.insightId)) return agentError(400, "bad_insight_id", "That isn't a valid Insight ID.", false);
    try {
      scope = await accessibleInsight(session.analyst, parsed.insightId);
    } catch {
      return agentError(502, "access_check_failed", "Couldn't check access to that Insight with Sumo. Try again.", true);
    }
    if (!scope) {
      console.warn(`[soc-buddy] ${session.analyst} denied chat scope ${String(parsed.insightId).slice(0, 64)}`);
      return agentError(403, "insight_forbidden", `You don't have access to ${String(parsed.insightId).slice(0, 64)}, so the assistant can't open it.`, false);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${backendUrl()}/chat`, {
      method: "POST",
      headers: {
        ...backendHeaders(session.analyst),
        ...(scope ? { "x-soc-insight-id": scope.id, "x-soc-insight": scope.readableId } : {}),
      },
      body,
      signal: req.signal, // the analyst pressing Stop aborts the agent too
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") return new Response(null, { status: 499 });
    return unreachable();
  }

  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => "");
    console.error(`[soc-buddy] agent backend ${upstream.status}: ${detail.slice(0, 300)}`);
    return agentError(502, "backend_error", `The agent backend returned ${upstream.status}. Try again.`, upstream.status >= 500);
  }

  const headers = new Headers();
  for (const h of ["content-type", "x-vercel-ai-ui-message-stream", "cache-control"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(upstream.body, { status: 200, headers });
}
