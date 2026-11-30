import type { NextRequest } from "next/server";
import { agentError, backendHeaders, backendUrl, unreachable } from "@/lib/agent-backend";
import { currentSession } from "@/lib/session";

/**
 * The browser's only door to the agent. Checks the analyst's session, then
 * forwards the chat turn to the agent backend with the service token and
 * streams the answer straight back.
 */
export async function POST(req: NextRequest) {
  const session = await currentSession();
  if (!session) return agentError(401, "not_signed_in", "Sign in to use the assistant.", false);

  const body = await req.text();
  if (body.length > 512 * 1024) return agentError(413, "too_large", "This conversation is too long. Start a new one.", false);

  let upstream: Response;
  try {
    upstream = await fetch(`${backendUrl()}/chat`, {
      method: "POST",
      headers: backendHeaders(session.analyst),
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
