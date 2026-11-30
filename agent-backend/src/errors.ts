/**
 * Turns provider, gateway and app failures into one short message the
 * analyst can act on, with a "retryable" hint. Raw provider errors can carry
 * request details, so they're logged on the server and summarised here.
 */
import { APICallError, InvalidToolInputError, NoSuchToolError, RetryError } from "ai";
import { AppError } from "./app-client.ts";
import { config, modelLabel } from "./config.ts";

export type AgentFailure = { code: string; message: string; retryable: boolean };

export function classify(err: unknown): AgentFailure {
  const inner = RetryError.isInstance(err) ? err.lastError : err;
  if (inner instanceof AppError) {
    return { code: "app_unavailable", message: inner.message, retryable: inner.retryable };
  }
  if (APICallError.isInstance(inner)) {
    const s = inner.statusCode ?? 0;
    if (s === 401 || s === 403) {
      return {
        code: "model_auth",
        message:
          config.provider === "gateway"
            ? "AI Gateway rejected the API key. Check AI_GATEWAY_API_KEY in agent-backend/.env.local."
            : `The model server refused the request (${s}).`,
        retryable: false,
      };
    }
    if (s === 402) return { code: "model_quota", message: "AI Gateway credits are used up for this team.", retryable: false };
    if (s === 404) return { code: "model_not_found", message: `Model not found: ${modelLabel()}.`, retryable: false };
    if (s === 429) return { code: "model_rate_limited", message: "The model provider is rate limiting requests. Try again in a moment.", retryable: true };
    if (s >= 500 || s === 0) {
      return { code: "model_unavailable", message: `The model provider is unavailable (${s || "no response"}) after retries and fallback.`, retryable: true };
    }
  }
  const msg = inner instanceof Error ? inner.message : String(inner);
  if (/free tier|do(es)? not have access to this model|insufficient (funds|credits)/i.test(msg)) {
    return {
      code: "model_access",
      message: `Your AI Gateway plan can't use ${config.gatewayModel}. Add AI Gateway credits in the Vercel dashboard, or set MODEL_PROVIDER=local in agent-backend/.env.local to use the local model.`,
      retryable: false,
    };
  }
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|ETIMEDOUT|socket/i.test(msg)) {
    return {
      code: "model_unreachable",
      message:
        config.provider === "local"
          ? `Can't reach the local model at ${config.localBaseUrl}. Is Ollama running?`
          : "Can't reach AI Gateway. Check your network.",
      retryable: true,
    };
  }
  if (/timeout|aborted/i.test(msg)) return { code: "timeout", message: "The model took too long to answer.", retryable: true };
  return { code: "agent_error", message: `The agent failed: ${msg.slice(0, 200)}`, retryable: true };
}

/** Errors that belong to one tool call, not to the whole turn. */
export const isToolError = (err: unknown) =>
  err instanceof AppError || InvalidToolInputError.isInstance(err) || NoSuchToolError.isInstance(err) || (err as Error)?.name === "ZodError";

/** What the chat stream carries to the browser. Parsed by the panel. */
export const encodeFailure = (f: AgentFailure) => JSON.stringify({ agentError: f });
