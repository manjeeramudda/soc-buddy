/**
 * The app's side of the agent backend connection. Only the server talks to
 * the backend, with the service token; the browser only sees /api/chat/*.
 */
import "server-only";

export const backendUrl = () => (process.env.AGENT_BACKEND_URL ?? "http://localhost:3003").replace(/\/+$/, "");

export function backendHeaders(analyst?: string): HeadersInit {
  const token = process.env.AGENT_SERVICE_TOKEN;
  if (!token) throw new Error("AGENT_SERVICE_TOKEN must be set in .env.local");
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    ...(analyst ? { "x-soc-analyst": analyst } : {}),
  };
}

/** A JSON error the chat panel understands: what failed, and whether a retry can help. */
export const agentError = (status: number, code: string, message: string, retryable: boolean) =>
  Response.json({ error: message, code, retryable }, { status });

export const unreachable = () =>
  agentError(
    503,
    "backend_unreachable",
    `The SOC Buddy agent isn't reachable at ${backendUrl()}. Start it with "npm run dev" in agent-backend/, then retry. The queue keeps working without it.`,
    true,
  );
