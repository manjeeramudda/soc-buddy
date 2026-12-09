/**
 * Append-only audit log: one JSON line per event in data/audit.jsonl.
 * Every tool call is written with its input and output, who asked, and from
 * which conversation. The analyst reads it in the chat panel's Audit tab.
 *
 * DECISION: hosted runtimes (Lambda, Vercel Functions) have no durable disk,
 * so with AUDIT_SINK=stdout each event is printed as one "[audit] {json}"
 * line instead and kept by the platform's logs (CloudWatch, Vercel). The
 * Audit tab then points there. Production would use a durable append-only store.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { config } from "./config.ts";

export type AuditEvent = {
  ts: string;
  type: "chat_start" | "tool_call" | "chat_end" | "chat_error" | "guardrail";
  analyst: string;
  chatId: string;
  /** The Insight the conversation was scoped to, if any. */
  insightId?: string;
  tool?: string;
  toolCallId?: string;
  input?: unknown;
  output?: unknown;
  ok?: boolean;
  error?: string;
  ms?: number;
  model?: string;
  question?: string;
};

const MAX_FIELD = 8_000;

/** Large outputs are cut so one log line stays readable; the cut is marked. */
function clip(v: unknown): unknown {
  if (v === undefined) return undefined;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s.length <= MAX_FIELD) return v;
  return `${s.slice(0, MAX_FIELD)}… [truncated ${s.length - MAX_FIELD} chars]`;
}

let ready: Promise<unknown> | undefined;
// Writes are chained so lines never interleave.
let queue: Promise<void> = Promise.resolve();

export function audit(e: Omit<AuditEvent, "ts">): Promise<void> {
  const json = JSON.stringify({ ts: new Date().toISOString(), ...e, input: clip(e.input), output: clip(e.output) });
  if (config.auditSink === "stdout") {
    console.log(`[audit] ${json}`);
    return Promise.resolve();
  }
  const line = json + "\n";
  ready ??= mkdir(dirname(config.auditFile), { recursive: true });
  queue = queue
    .then(() => ready)
    .then(() => appendFile(config.auditFile, line, "utf8"))
    .catch((err) => console.error(`[agent] audit write failed: ${(err as Error).message}`));
  return queue;
}

export async function readAudit(limit = 200, chatId?: string, insightId?: string): Promise<AuditEvent[]> {
  if (config.auditSink === "stdout") return []; // the events are in the platform logs
  let text = "";
  try {
    text = await readFile(config.auditFile, "utf8");
  } catch {
    return [];
  }
  const events: AuditEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as AuditEvent;
      if ((!chatId || e.chatId === chatId) && (!insightId || e.insightId === insightId)) events.push(e);
    } catch {
      // skip a partial line
    }
  }
  return events.slice(-limit).reverse();
}
