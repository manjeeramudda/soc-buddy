/**
 * Backend configuration, read once from the environment (.env.local).
 * Secrets stay in this process; nothing here is sent to the browser.
 */

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`[agent] ${name} must be set in agent-backend/.env.local (see README.md)`);
    process.exit(1);
  }
  return v;
}

const provider = (process.env.MODEL_PROVIDER ?? "auto").toLowerCase();
const gatewayKey = process.env.AI_GATEWAY_API_KEY;

export const config = {
  port: Number(process.env.PORT ?? 3003),
  /** 127.0.0.1 on a laptop; hosted runtimes (Lambda Web Adapter, containers) need 0.0.0.0. */
  host: process.env.HOST ?? "127.0.0.1",
  appUrl: (process.env.APP_URL ?? "http://localhost:3002").replace(/\/+$/, ""),
  serviceToken: required("AGENT_SERVICE_TOKEN"),
  /** "gateway" when explicitly chosen, or "auto" with a Gateway key present; otherwise the local model. */
  provider: (provider === "gateway" || (provider === "auto" && gatewayKey) ? "gateway" : "local") as "gateway" | "local",
  gatewayModel: process.env.GATEWAY_MODEL ?? "anthropic/claude-haiku-5.5",
  /** Gateway provider order: Anthropic first, Amazon Bedrock as the fallback. */
  gatewayOrder: (process.env.GATEWAY_PROVIDER_ORDER ?? "anthropic,bedrock").split(",").map((s) => s.trim()).filter(Boolean),
  localModel: process.env.LOCAL_MODEL_ID ?? "llama3.1:8b",
  localBaseUrl: process.env.LOCAL_MODEL_BASE_URL ?? "http://localhost:11434/v1",
  auditFile: process.env.AUDIT_FILE ?? new URL("../data/audit.jsonl", import.meta.url).pathname,
  /** "file" appends to auditFile (laptop). "stdout" prints each event, for hosted runtimes with no durable disk. */
  auditSink: (process.env.AUDIT_SINK === "stdout" ? "stdout" : "file") as "file" | "stdout",
  maxSteps: Number(process.env.AGENT_MAX_STEPS ?? 8),
  /**
   * Whether trace spans carry prompts, tool results and answers (alert data,
   * usernames, IPs). On by default so a flagged turn can be read in its trace;
   * TRACE_CONTENT=off keeps only timings, tokens, IDs and guardrail flags.
   */
  traceContent: (process.env.TRACE_CONTENT ?? "on").toLowerCase() !== "off",
};

export const modelLabel = () =>
  config.provider === "gateway"
    ? `AI Gateway ${config.gatewayModel}${config.gatewayOrder.length ? ` (${config.gatewayOrder.join(" → ")})` : ""}`
    : `local ${config.localModel}`;
