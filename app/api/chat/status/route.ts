import { connection } from "next/server";
import { backendUrl } from "@/lib/agent-backend";

/** Is the agent backend up, and which model is it using? Polled by the chat panel. */
export async function GET() {
  await connection();
  try {
    const r = await fetch(`${backendUrl()}/health`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    const body = (await r.json()) as { model?: string };
    return Response.json({ up: r.ok, model: body.model ?? null });
  } catch {
    return Response.json({ up: false, model: null });
  }
}
