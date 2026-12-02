/**
 * The one model call in SOC Buddy: rewrite Sumo's triage as a short plain
 * paragraph. The model gets only what Sumo already concluded, plus the next
 * steps SOC Buddy allows, and is told not
 * to add facts. It doesn't investigate, call tools, or decide anything.
 *
 * DECISION: cached per Sumo triage (triage ID + verdict), so each Insight
 * costs one call no matter how often it's opened. "Regenerate" bypasses the
 * cache. If Sumo re-triages, the triage ID changes and the cache misses.
 *
 * Providers (EXPLAIN_PROVIDER):
 *  - local:   Ollama via its OpenAI-compatible API (build and testing)
 *  - bedrock: Claude on Amazon Bedrock with the AWS profile
 *  - gateway: Vercel AI Gateway (AI_GATEWAY_API_KEY), the same model as the
 *             agent backend, so the hosted deployments compare like for like
 */
import "server-only";
import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { generateText } from "ai";
import type { InsightDetail, Triage } from "./sumo";

export type Explanation = {
  text: string;
  /** "model" when rewritten; "sumo" when falling back to Sumo's own summary. */
  source: "model" | "sumo";
  model: string;
  cached: boolean;
  ms?: number;
  error?: string;
};

type Store = {
  cache: Map<string, Explanation>;
  inflight: Map<string, Promise<Explanation>>;
  calls: { day: string; count: number };
};
// On globalThis so the cache survives dev hot reloads.
const g = globalThis as typeof globalThis & { __socBuddy?: Store };
const store: Store = (g.__socBuddy ??= { cache: new Map(), inflight: new Map(), calls: { day: "", count: 0 } });
store.inflight ??= new Map(); // a store created by an older version of this module

const today = () => new Date().toISOString().slice(0, 10);

export function modelCallsToday() {
  return store.calls.day === today() ? store.calls.count : 0;
}

const gatewayOrder = () =>
  (process.env.GATEWAY_PROVIDER_ORDER ?? "anthropic,bedrock").split(",").map((s) => s.trim()).filter(Boolean);

function model() {
  const provider = process.env.EXPLAIN_PROVIDER ?? "local";
  if (provider === "gateway") {
    // A plain "provider/model" string routes through AI Gateway. Defaults match agent-backend/src/config.ts.
    const id = process.env.GATEWAY_MODEL ?? "anthropic/claude-haiku-5.5";
    return { model: id, name: `AI Gateway ${id}`, gateway: true };
  }
  if (provider === "bedrock") {
    const id = process.env.BEDROCK_MODEL_ID;
    if (!id) throw new Error("BEDROCK_MODEL_ID must be set when EXPLAIN_PROVIDER=bedrock");
    const bedrock = createAmazonBedrock({
      region: process.env.AWS_REGION ?? "us-east-1",
      credentialProvider: fromNodeProviderChain(),
    });
    return { model: bedrock(id), name: `Bedrock ${id}` };
  }
  const id = process.env.LOCAL_MODEL_ID ?? "llama3.1:8b";
  const local = createOpenAICompatible({
    name: "ollama",
    baseURL: process.env.LOCAL_MODEL_BASE_URL ?? "http://localhost:11434/v1",
  });
  return { model: local.chatModel(id), name: `local ${id}` };
}

// DECISION: one short paragraph (a structured What/Why/Next read as too
// verbose). Any next step may only come from the options SOC Buddy passes in,
// so the model never invents an action.
const SYSTEM = `You explain security alerts to junior SOC analysts in plain English. Avoid jargon.
Use ONLY the facts provided. Do not add facts or guesses.
Write 2 or 3 short sentences as one paragraph, no markdown, no lists, no labels, no preamble:
what happened (naming the user or host), why Sumo Logic's analysis reached its verdict, and, if useful, one next step chosen ONLY from the "Options for next steps" given.`;

function facts(i: InsightDetail, t: Triage | null, options: string[]) {
  const lines = [
    `Insight: ${i.readableId} "${i.name}", severity ${i.severity}, entity ${i.entity.type} ${i.entity.value}.`,
    i.summary && `Sumo summary: ${i.summary}`,
    t && `Sumo AI verdict: ${t.verdict}${t.recommendedSeverity ? `, recommended severity ${t.recommendedSeverity}` : ""}.`,
    ...(t?.keyEvidence ?? []).flatMap((e) => [
      `Evidence: ${e.title}. ${e.reasoning}`,
      ...e.signals.map((s) => `  Root cause (${s.title}): ${s.rootCause}`),
    ]),
    ...(!t ? i.signals.map((s) => `Signal: ${s.name} (${s.stage}). ${s.summary}`) : []),
    `Options for next steps: ${options.join("; ")}.`,
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * @param options what the analyst can do in SOC Buddy for this Insight
 *   (the allowed containment actions plus always-available steps).
 */
const cacheKey = (i: InsightDetail, t: Triage | null) => `v3:${i.id}:${t?.id ?? "none"}:${t?.verdict ?? "none"}`;

/** The cached summary for this triage, or null. Never calls the model. */
export function peekExplanation(i: InsightDetail, t: Triage | null): Explanation | null {
  const hit = store.cache.get(cacheKey(i, t));
  return hit ? { ...hit, cached: true } : null;
}

export async function explainInsight(
  i: InsightDetail,
  t: Triage | null,
  options: string[],
  regenerate = false,
): Promise<Explanation> {
  // v3: paragraph format. Rewrites cached in older formats are ignored.
  const key = cacheKey(i, t);
  const hit = store.cache.get(key);
  if (hit && !regenerate) return { ...hit, cached: true };
  // Two opens at once (or React dev double effects) share one model call.
  const pending = store.inflight.get(key);
  if (pending) return pending;
  const p = generate(i, t, options, key).finally(() => store.inflight.delete(key));
  store.inflight.set(key, p);
  return p;
}

async function generate(i: InsightDetail, t: Triage | null, options: string[], key: string): Promise<Explanation> {
  let name = "unknown";
  const started = Date.now();
  try {
    const m = model();
    name = m.name;
    if (store.calls.day !== today()) store.calls = { day: today(), count: 0 };
    store.calls.count++;
    console.log(`[soc-buddy] model call: explain ${i.readableId} with ${name}`);
    const { text } = await generateText({
      model: m.model,
      system: SYSTEM,
      prompt: facts(i, t, options),
      temperature: 0.2,
      maxOutputTokens: 220,
      abortSignal: AbortSignal.timeout(90_000),
      // Gemini 2.5 "thinks" by default and that counts against maxOutputTokens, cutting
      // the paragraph short. A rewrite needs no reasoning; other providers ignore this option.
      ...("gateway" in m
        ? { providerOptions: { gateway: { order: gatewayOrder() }, google: { thinkingConfig: { thinkingBudget: 0 } } } }
        : {}),
    });
    const out: Explanation = {
      text: text.trim(),
      source: "model",
      model: name,
      cached: false,
      ms: Date.now() - started,
    };
    store.cache.set(key, out);
    return out;
  } catch (err) {
    // Don't cache failures: the next open retries.
    return {
      text: i.summary || "Sumo has no summary for this Insight.",
      source: "sumo",
      model: name,
      cached: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
