/**
 * The only way the agent reads data: SOC Buddy's read-only /api/agent/*
 * endpoints, authenticated with the shared service token. The backend never
 * talks to Sumo Logic or AWS directly, and the service token can't reach any
 * endpoint that changes state (comments, containment).
 */
import { config } from "./config.ts";

export class AppError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  constructor(status: number, message: string, retryable: boolean) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.retryable = retryable;
  }
}

// A short cache so one agent turn that looks at the same Insight several
// times (list, then detail, then correlation) costs one Sumo round trip.
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
const TTL_MS = 30_000;

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.appUrl}/api/agent${path}`, {
      ...init,
      headers: { authorization: `Bearer ${config.serviceToken}`, "content-type": "application/json", ...init.headers },
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new AppError(503, `SOC Buddy app unreachable at ${config.appUrl}: ${(err as Error).message}`, true);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // fall through with the raw text below
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? text.slice(0, 300);
    throw new AppError(res.status, `SOC Buddy ${res.status} on ${path}: ${msg}`, res.status === 429 || res.status >= 500);
  }
  return body as T;
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  const value = load().catch((err) => {
    cache.delete(key); // never cache a failure
    throw err;
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

// ── Shapes returned by the app (see agent-backend/README.md) ────────────────

export type QueueRow = {
  id: string;
  readableId: string;
  name: string;
  severity: string;
  recommendedSeverity: string | null;
  verdict: string | null;
  confidence: number | null;
  status: string;
  created: string;
  entity: { type: string; value: string };
  signalCount: number;
  commentCount: number;
  /** Sumo didn't answer the triage or comments lookup for this row. */
  triageUnavailable?: boolean;
  commentsUnavailable?: boolean;
  summary: string;
};

export type Signal = {
  id: string;
  name: string;
  stage: string;
  severity: number;
  time: string;
  summary: string;
  ips: string[];
  hosts: string[];
  users: string[];
  /** Free text from the signal's records. Untrusted. */
  details: string[];
};

export type InsightDetail = {
  insight: Omit<QueueRow, "verdict" | "recommendedSeverity" | "commentCount"> & { mitre: string[]; signals: Signal[] };
  triage: {
    id: string;
    verdict: string;
    recommendedSeverity: string | null;
    keyEvidence: { title: string; reasoning: string; signals: { title: string; summary: string; rootCause: string; verdict: string }[] }[];
  } | null;
  comments: { id: string; author: string; time: string; body: string }[];
  sumoUrl: string;
  containment: { type: string; label: string; target: string | null }[];
  /** The deployment has containment and comments turned off (SOC_READ_ONLY). */
  readOnly?: boolean;
};

export type Summary = { text: string; source: "model" | "sumo"; model: string; cached: boolean; error?: string };

// ── Calls ───────────────────────────────────────────────────────────────────

export const app = {
  queue: () => cached("queue", () => call<{ insights: QueueRow[] }>("/insights")).then((r) => r.insights),
  insight: (id: string) => cached(`insight:${id}`, () => call<InsightDetail>(`/insights/${encodeURIComponent(id)}`)),
  /** cachedOnly: return the cached summary or null, never trigger a model call. */
  summary: (id: string, cachedOnly = false) =>
    call<Summary | null>(`/insights/${encodeURIComponent(id)}/summary`, { method: "POST", body: JSON.stringify({ cachedOnly }) }),
  handoff: (id: string) => call<{ note: string; summarySource: string }>(`/insights/${encodeURIComponent(id)}/handoff`),
  context: (kind: string, value: string) =>
    cached(`ctx:${kind}:${value}`, () =>
      call<{ result: Record<string, unknown> }>("/context", { method: "POST", body: JSON.stringify({ kind, value }) }),
    ).then((r) => r.result),
};

/** Resolve "INSIGHT-12", "12" or a Sumo UUID to the Insight's id. */
export async function resolveInsightId(ref: string): Promise<string> {
  const q = ref.trim();
  const rows = await app.queue();
  const norm = (s: string) => s.toUpperCase().replace(/^INSIGHT-?/, "");
  const hit = rows.find((r) => r.id === q || r.readableId.toUpperCase() === q.toUpperCase() || norm(r.readableId) === norm(q));
  if (hit) return hit.id;
  if (/^[0-9a-f-]{20,}$/i.test(q)) return q;
  throw new AppError(404, `No Insight matches "${ref}". Use listInsights to see the readable IDs.`, false);
}
