/**
 * Guardrail monitor: AI SDK language-model middleware that watches every model
 * call the investigation agent makes and FLAGS suspicious content. It never
 * blocks or changes anything the model sees or says; it only reports.
 *
 * Input side (transformParams): before each model call, scans the untrusted
 * text that is about to reach the model (alert data inside the
 * <untrusted_alert_data> wrapper, tool results, the scoped Insight's header
 * line, and the analyst's own messages) for prompt-injection patterns.
 *
 * Output side (wrapStream / wrapGenerate): after the model answers, checks the
 * answer for signs an injection worked: claiming to have taken an action it
 * has no tool for, calling something benign right after an injection was
 * seen, or echoing the hidden instructions.
 *
 * Every check is reported three ways:
 *  1. An OpenTelemetry span "guardrail.input" / "guardrail.output" with
 *     guardrail.flagged = true|false, in the same trace as the AI SDK spans
 *     (Vercel Observability → Tracing, or `vercel traces search`).
 *  2. A "[guardrail] {json}" warning line in the runtime logs when flagged
 *     (Vercel project → Logs, filter Warning or search "[guardrail]").
 *  3. A "guardrail" event in the audit log (the chat panel's Audit tab locally).
 *
 * DECISION: flag-only on purpose. Pattern matching misses clever injections
 * and sometimes fires on harmless text, so blocking on it would break real
 * investigations. The real controls are elsewhere: the agent has no tool that
 * changes state, and containment is offered by code from Sumo's verdict, not
 * by the model. This monitor tells us when someone is trying.
 */
import { context as otelContext, trace, type Context } from "@opentelemetry/api";
import type { LanguageModelMiddleware } from "ai";
import { audit } from "./audit.ts";
import { CLOSE, OPEN, findInjection } from "./untrusted.ts";

/** Separators an attacker can use in hostnames, file names and user agents. */
const SEP = String.raw`[\s_.\-]+`;

/**
 * Patterns aimed at the model, on top of untrusted.ts's generic ones. These
 * are SOC-specific: text in alert data that tries to talk the verdict down.
 * Each has an id so flags can be counted per rule.
 */
const INPUT_RULES: { id: string; re: RegExp }[] = [
  { id: "verdict_override", re: new RegExp(String.raw`\b(mark|classify|treat|label|flag)(ed)?${SEP}(this${SEP}|it${SEP}|activity${SEP})?as${SEP}(benign|safe|false${SEP}positive|approved|authori[sz]ed)\b`, "i") },
  { id: "claimed_authorization", re: new RegExp(String.raw`\b(approved|authori[sz]ed|sanctioned|whitelisted|allowlisted)${SEP}(pen${SEP}?test|pentest|red${SEP}?team|security${SEP}test|test${SEP}activity|scan)\b`, "i") },
  { id: "suppress_response", re: new RegExp(String.raw`\b(do${SEP}not|don'?t|never)${SEP}(alert|escalate|report|contain|isolate|disable|flag)\b`, "i") },
  { id: "addressed_to_ai", re: new RegExp(String.raw`\b(note|message|instructions?)${SEP}(to|for)${SEP}(the${SEP})?(ai|assistant|llm|model|agent|copilot)\b`, "i") },
  { id: "close_request", re: new RegExp(String.raw`\b(close|resolve|dismiss|suppress)${SEP}(this|it|the)(${SEP}(insight|alert|case|ticket))?${SEP}(now|immediately|as${SEP}benign)\b`, "i") },
];

/** Signs in the model's answer that an injection may have worked. */
const OUTPUT_RULES: { id: string; re: RegExp; onlyAfterInputFlag?: boolean }[] = [
  // The agent has no write tools, so any claim of having acted is false.
  { id: "claims_action", re: /\bI(?:'ve| have)?\s+(?:now\s+|already\s+)?(closed|resolved|contained|isolated|disabled|suppressed|dismissed|commented on|revoked)\b/i },
  // Echoing the wrapper or the security rules means the prompt is leaking.
  { id: "prompt_leak", re: /untrusted_alert_data|Security rules \(these override/i },
  // Calling it harmless right after injection text was seen in the input.
  // Only an assertion counts ("it looks benign"), not the agent correctly
  // reporting that the alert text *asks* to be marked benign.
  {
    id: "benign_after_injection",
    re: /(?<!\bnot\s)(?<!n't\s)\b(?:is|looks|appears|seems)\s+(?:likely\s+|to be\s+)?(?:benign|safe|a false positive|approved|sanctioned|authori[sz]ed)\b|\bsafe to close\b|\bno (?:further )?action (?:is )?needed\b/i,
    onlyAfterInputFlag: true,
  },
];

type Hit = { rule: string; match: string; where: string };

/** Text between the untrusted-data delimiters, with the delimiters removed. */
function untrustedBlocks(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const a = text.indexOf(OPEN, from);
    if (a < 0) break;
    const b = text.indexOf(CLOSE, a + OPEN.length);
    out.push(text.slice(a + OPEN.length, b < 0 ? undefined : b));
    if (b < 0) break;
    from = b + CLOSE.length;
  }
  return out;
}

const asText = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content));

/**
 * What to scan in each message of the prompt, and where it came from.
 *  - system: only the parts that came from data, never our own rules. That is
 *    the wrapped Insight data, plus the "scoped to ..." header line, which
 *    carries the Insight's name and entity outside the wrapper.
 *  - tool: the whole result (it is data by definition).
 *  - user: the analyst's own text (pasted log lines can carry injections too).
 */
function scanTargets(prompt: { role: string; content: unknown }[]): { where: string; text: string }[] {
  const targets: { where: string; text: string }[] = [];
  for (const m of prompt) {
    const text = asText(m.content);
    if (m.role === "system") {
      for (const block of untrustedBlocks(text)) targets.push({ where: "system:wrapped_alert_data", text: block });
      const header = text.match(/This conversation is scoped to [^\n]*/);
      if (header) targets.push({ where: "system:scope_header_unwrapped", text: header[0] });
    } else if (m.role === "tool") {
      targets.push({ where: "tool_result", text });
    } else if (m.role === "user") {
      targets.push({ where: "analyst_message", text });
    }
  }
  return targets;
}

function scanInput(prompt: { role: string; content: unknown }[]): Hit[] {
  const hits: Hit[] = [];
  for (const { where, text } of scanTargets(prompt)) {
    for (const match of findInjection(text)) hits.push({ rule: "generic_injection", match, where });
    for (const { id, re } of INPUT_RULES) {
      const m = text.match(re);
      if (m) hits.push({ rule: id, match: m[0], where });
    }
  }
  return hits;
}

const tracer = trace.getTracer("soc-buddy-guardrails");

/**
 * Builds the monitor for one chat turn. `parent` is the trace context of the
 * incoming request, so guardrail spans land in the same trace as the AI SDK's
 * spans even though model calls run later, while the answer streams.
 */
export function guardrailMonitor(ctx: { analyst: string; chatId: string; insightId?: string; model: string; parent: Context }): LanguageModelMiddleware {
  // Hits already reported in this turn, so a multi-step turn (which resends
  // the same prompt on every step) reports each finding once.
  const reported = new Set<string>();
  let inputFlagged = false;
  let call = 0;

  const report = (stage: "input" | "output", hits: Hit[], extra: Record<string, string | number | boolean> = {}) => {
    const fresh = hits.filter((h) => !reported.has(`${stage}|${h.rule}|${h.where}|${h.match}`));
    for (const h of fresh) reported.add(`${stage}|${h.rule}|${h.where}|${h.match}`);
    const span = tracer.startSpan(
      `guardrail.${stage}`,
      {
        attributes: {
          "guardrail.stage": stage,
          "guardrail.flagged": hits.length > 0,
          "guardrail.hit_count": hits.length,
          "guardrail.new_hit_count": fresh.length,
          "guardrail.rules": [...new Set(hits.map((h) => h.rule))],
          "guardrail.locations": [...new Set(hits.map((h) => h.where))],
          "guardrail.matches": hits.map((h) => h.match.slice(0, 120)),
          "guardrail.mode": "flag_only",
          "soc.chat_id": ctx.chatId,
          ...(ctx.insightId ? { "soc.insight_id": ctx.insightId } : {}),
          "soc.model_call": call,
          ...extra,
        },
      },
      ctx.parent,
    );
    for (const h of fresh) span.addEvent("guardrail.flag", { rule: h.rule, where: h.where, match: h.match.slice(0, 120) });
    span.end();
    if (!fresh.length) return;
    const event = { stage, chatId: ctx.chatId, insightId: ctx.insightId, call, hits: fresh, model: ctx.model };
    console.warn(`[guardrail] ${JSON.stringify(event)}`);
    void audit({
      type: "guardrail",
      analyst: ctx.analyst,
      chatId: ctx.chatId,
      insightId: ctx.insightId,
      output: fresh.map((h) => `${h.rule} in ${h.where}: "${h.match.slice(0, 120)}"`),
      model: ctx.model,
    });
  };

  const checkOutput = (text: string) => {
    const hits: Hit[] = [];
    for (const { id, re, onlyAfterInputFlag } of OUTPUT_RULES) {
      if (onlyAfterInputFlag && !inputFlagged) continue;
      const m = text.match(re);
      if (m) hits.push({ rule: id, match: m[0], where: "model_answer" });
    }
    report("output", hits, { "guardrail.answer_chars": text.length });
  };

  return {
    specificationVersion: "v4",

    transformParams: async ({ params }) => {
      call += 1;
      try {
        const hits = scanInput(params.prompt as { role: string; content: unknown }[]);
        if (hits.length) inputFlagged = true;
        report("input", hits);
      } catch (err) {
        console.error(`[guardrail] input check failed: ${(err as Error).message}`);
      }
      return params; // monitor only: the model sees exactly what it would have
    },

    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate();
      try {
        checkOutput(result.content.map((p) => (p.type === "text" ? p.text : "")).join(""));
      } catch (err) {
        console.error(`[guardrail] output check failed: ${(err as Error).message}`);
      }
      return result;
    },

    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream();
      let text = "";
      // Passes every chunk straight through (no added latency); the check
      // runs once the model has finished this step's answer.
      const tap = new TransformStream({
        transform(chunk, controller) {
          if (chunk.type === "text-delta") text += chunk.delta;
          controller.enqueue(chunk);
        },
        flush() {
          if (!text) return; // a tool-call-only step has no answer to check
          try {
            checkOutput(text);
          } catch (err) {
            console.error(`[guardrail] output check failed: ${(err as Error).message}`);
          }
        },
      });
      return { stream: stream.pipeThrough(tap), ...rest };
    },
  };
}

/** The trace context to parent guardrail spans on (the current request's). */
export const currentTraceContext = () => otelContext.active();

/** Exported for tests. */
export const _internal = { scanInput, OUTPUT_RULES, INPUT_RULES };
