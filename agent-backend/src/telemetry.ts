/**
 * OpenTelemetry setup. Imported first by server.ts, so it runs before
 * anything that makes HTTP calls.
 *
 * - @vercel/otel registers the tracer provider. On Vercel the spans go to
 *   Vercel Tracing (Observability → Tracing, or `vercel traces`), once the
 *   project has a sampling rule. Elsewhere it exports over OTLP when
 *   OTEL_EXPORTER_OTLP_ENDPOINT is set, and otherwise does nothing.
 * - registerTelemetry(new OpenTelemetry()) turns on the AI SDK 7's own spans:
 *   one "invoke_agent soc-buddy-investigation" span per chat turn, with a
 *   span per step, per model call (tokens, latency, provider) and per tool
 *   call nested inside it.
 */
import { OpenTelemetry } from "@ai-sdk/otel";
import { registerOTel } from "@vercel/otel";
import { registerTelemetry } from "ai";

registerOTel({ serviceName: process.env.OTEL_SERVICE_NAME ?? process.env.VERCEL_PROJECT_NAME ?? "soc-buddy-agent" });

// Name the root span after the agent's functionId instead of the model ID.
registerTelemetry(new OpenTelemetry({ agentSpanName: "functionId" }));
