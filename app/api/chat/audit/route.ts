import { connection, type NextRequest } from "next/server";
import { agentError, backendHeaders, backendUrl, unreachable } from "@/lib/agent-backend";
import { currentSession } from "@/lib/session";

/** The agent's audit log (every tool call with input and output), for the chat panel's Audit tab. */
export async function GET(req: NextRequest) {
  await connection();
  if (!(await currentSession())) return agentError(401, "not_signed_in", "Sign in to view the audit log.", false);
  const qs = new URLSearchParams();
  const chatId = req.nextUrl.searchParams.get("chatId");
  if (chatId) qs.set("chatId", chatId);
  qs.set("limit", req.nextUrl.searchParams.get("limit") ?? "200");
  try {
    const r = await fetch(`${backendUrl()}/audit?${qs}`, { headers: backendHeaders(), cache: "no-store" });
    if (!r.ok) return agentError(502, "backend_error", `The agent backend returned ${r.status}.`, true);
    return Response.json(await r.json());
  } catch {
    return unreachable();
  }
}
