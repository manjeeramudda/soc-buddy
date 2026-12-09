/**
 * SOC Buddy agent backend. Only the SOC Buddy app calls it, from its server,
 * with the shared service token; the browser never reaches this port.
 *
 *   GET  /health  liveness + which model is configured (no token needed)
 *   POST /chat    one chat turn, streamed as an AI SDK UI message stream
 *   GET  /audit   the audit log, newest first
 *
 * See README.md for the full contract.
 */
// First: tracing must be registered before anything makes HTTP calls.
import "./telemetry.ts";
import { timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { context, propagation } from "@opentelemetry/api";
import { createAgentUIStreamResponse, safeValidateUIMessages, type UIMessage } from "ai";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createAgent, errorText } from "./agent.ts";
import { audit, readAudit } from "./audit.ts";
import { config, modelLabel } from "./config.ts";
import { classify, encodeFailure, isToolError } from "./errors.ts";
import { loadScopeContext, requestedWindow, routeView, type Scope } from "./scope.ts";

const app = new Hono();

const tokenOk = (header: string | undefined) => {
  const want = Buffer.from(`Bearer ${config.serviceToken}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
};

// Join the caller's trace when it sends one (a traceparent header), so the
// agent's spans nest under the incoming request.
app.use("*", async (c, next) => {
  const parent = propagation.extract(context.active(), Object.fromEntries(c.req.raw.headers));
  return context.with(parent, next);
});

app.get("/health", (c) => c.json({ ok: true, model: modelLabel(), provider: config.provider }));

app.use("*", async (c, next) => {
  if (!tokenOk(c.req.header("authorization"))) return c.json({ error: "Missing or invalid service token" }, 401);
  await next();
});

app.post("/chat", bodyLimit({ maxSize: 512 * 1024 }), async (c) => {
  const analyst = (c.req.header("x-soc-analyst") ?? "").replace(/[^\w.@ -]/g, "").slice(0, 64);
  if (!analyst) return c.json({ error: "x-soc-analyst header is required" }, 400);

  // Insight scope comes only from the app's headers, set after it checked the
  // analyst can access that Insight. Anything in the body is ignored.
  const scopeId = c.req.header("x-soc-insight-id") ?? "";
  const scopeRef = c.req.header("x-soc-insight") ?? "";
  const scope: Scope | undefined =
    /^[0-9a-f-]{20,64}$/i.test(scopeId) && /^INSIGHT-\d{1,8}$/.test(scopeRef) ? { id: scopeId, readableId: scopeRef } : undefined;

  const body = (await c.req.json().catch(() => null)) as { id?: string; messages?: unknown } | null;
  const chatId = String(body?.id ?? "unknown").slice(0, 64);
  const parsed = await safeValidateUIMessages<UIMessage>({ messages: body?.messages });
  if (!parsed.success) return c.json({ error: `Invalid messages: ${parsed.error.message}` }, 400);
  // Keep the conversation bounded: the last 30 messages are plenty for a review.
  const messages = parsed.data.slice(-30);

  const last = messages.at(-1);
  const question = last?.parts.map((p) => (p.type === "text" ? p.text : "")).join("").slice(0, 2000);
  const insightId = scope?.readableId;
  void audit({ type: "chat_start", analyst, chatId, insightId, question, model: modelLabel() });
  const t0 = Date.now();

  let scopeText: string | undefined;
  if (scope) {
    try {
      scopeText = (await loadScopeContext(scope)).text;
    } catch (err) {
      const f = classify(err);
      void audit({ type: "chat_error", analyst, chatId, insightId, error: `${f.code}: ${f.message}`, model: modelLabel() });
      return c.json({ error: `Couldn't load ${scope.readableId}: ${f.message}`, retryable: f.retryable }, 502);
    }
  }

  return createAgentUIStreamResponse({
    agent: createAgent({ analyst, chatId, scope, scopeText, route: routeView(messages, !!scope), requestedMinutes: requestedWindow(messages) }),
    uiMessages: messages,
    abortSignal: c.req.raw.signal,
    onFinish: () => {
      void audit({ type: "chat_end", analyst, chatId, insightId, ms: Date.now() - t0, model: modelLabel() });
    },
    // Called for stream errors and for failed tool calls. A tool failure goes
    // back to the model as plain text so it can correct itself (and to the
    // panel's tool row); only model/provider failures end the turn.
    onError: (err: unknown) => {
      if (isToolError(err)) return errorText(err).slice(0, 600); // audited by the agent's onStepEnd
      const f = classify(err);
      console.error(`[agent] ${f.code}: ${errorText(err)}`);
      void audit({ type: "chat_error", analyst, chatId, insightId, error: `${f.code}: ${f.message}`, model: modelLabel() });
      return encodeFailure(f);
    },
  });
});

app.get("/audit", async (c) => {
  const limit = Math.min(1000, Math.max(1, Number(c.req.query("limit") ?? 200) || 200));
  return c.json({
    sink: config.auditSink,
    events: await readAudit(limit, c.req.query("chatId") || undefined, c.req.query("insightId") || undefined),
  });
});

app.onError((err, c) => {
  console.error(`[agent] ${err.message}`);
  return c.json({ error: "Agent backend error", retryable: true }, 500);
});

// On Vercel the platform serves the default export (zero-config Hono).
// Everywhere else (laptop, Lambda Web Adapter) this process listens itself.
if (!process.env.VERCEL) {
  serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
    console.log(`[agent] SOC Buddy agent backend on http://localhost:${info.port} · model ${modelLabel()} · app ${config.appUrl}`);
  });
}

export default app;
