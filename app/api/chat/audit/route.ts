import { connection, type NextRequest } from "next/server";
import { agentError, backendHeaders, backendUrl, unreachable } from "@/lib/agent-backend";
import { requireUser } from "@/lib/session";
import { HttpError } from "@/lib/sumo";

/** The agent's audit log (every tool call with input and output), for the chat panel's Audit tab. */
export async function GET(req: NextRequest) {
  await connection();
  try {
    await requireUser();
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    return Response.json({ error: (err as Error).message }, { status });
  }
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
