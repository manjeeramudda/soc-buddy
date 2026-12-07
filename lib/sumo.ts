/**
 * Sumo Logic Cloud SIEM adapter. Server-side only.
 *
 * SOC Buddy reads the analysis Sumo already did instead of repeating it:
 *  - GET /insights            the queue
 *  - GET /insights/{id}       the Insight with its signals
 *  - GET /insights/{id}/triage  Sumo's AI SOC Analyst verdict and key evidence
 *  - GET/POST /insights/{id}/comments  the only write SOC Buddy makes to Sumo
 *
 * Adapted from soc-agent-vercel/lib/customer/sumo.ts, without the Workflow
 * SDK retry types: every call here is one request/response from a route
 * handler, so errors carry an HTTP status and the route returns it.
 *
 * Reads are cached ("use cache: remote") for a short time, shared by every user: they
 * take only IDs, never the session, and the routes check sign-in and role
 * before calling them. Past `revalidate` the cached copy is served while a
 * fresh one loads in the background; past `expire` the next request waits for
 * Sumo. Errors throw, and a throw is never cached. addComment clears that
 * Insight's comments so a new comment shows at once.
 *
 * "remote", not plain "use cache": on the hosting platforms plain "use cache"
 * output wasn't kept between requests (every queue load went to Sumo), because
 * a platform can replace or disable the in-memory handler. "remote" uses the
 * platform's shared cache where it has one (Vercel: Runtime Cache, per region,
 * shared by all instances) and falls back to in-memory where it doesn't.
 */
import "server-only";
import { cacheLife, cacheTag, revalidateTag } from "next/cache";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

function config() {
  const { SUMO_API_URL, SUMO_ACCESS_ID, SUMO_ACCESS_KEY } = process.env;
  if (!SUMO_API_URL || !SUMO_ACCESS_ID || !SUMO_ACCESS_KEY) {
    throw new HttpError(500, "SUMO_API_URL, SUMO_ACCESS_ID and SUMO_ACCESS_KEY must be set in .env.local");
  }
  return {
    base: SUMO_API_URL.replace(/\/+$/, "").replace(/\/api$/, ""),
    auth: "Basic " + Buffer.from(`${SUMO_ACCESS_ID}:${SUMO_ACCESS_KEY}`).toString("base64"),
  };
}

/**
 * DECISION: a read that Sumo rate-limits (429) or fails with a 5xx is retried
 * once after a short random wait. Without it, a queue load that fans out to
 * every Insight lost a few rows to 429 on each uncached load (2 of 25 in one
 * test burst), and those rows silently showed as untriaged. Writes are not
 * retried here, because a comment that did post must not post twice.
 */
const RETRY_WAIT_MS = [400, 1200] as const;

/** Returns null on 404 when `allow404` is set. */
async function sec<T>(path: string, init: RequestInit = {}, allow404 = false): Promise<T | null> {
  const { base, auth } = config();
  const send = () =>
    fetch(`${base}/api/sec/v1${path}`, {
      ...init,
      cache: "no-store",
      headers: { authorization: auth, accept: "application/json", "content-type": "application/json", ...init.headers },
    });
  let res = await send();
  const isRead = !init.method || init.method === "GET";
  if (isRead && (res.status === 429 || res.status >= 500)) {
    const [min, max] = RETRY_WAIT_MS;
    await new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
    res = await send();
  }
  if (res.status === 404 && allow404) return null;
  if (!res.ok) {
    const status = res.status === 429 || res.status >= 500 ? 502 : res.status;
    throw new HttpError(status, `Sumo ${res.status} on ${path}: ${(await res.text()).slice(0, 300)}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

// ── Types (what the UI receives) ────────────────────────────────────────────

export type Verdict = "MALICIOUS" | "SUSPICIOUS" | "BENIGN" | "INCONCLUSIVE" | "IN_PROGRESS" | "NOT_STARTED" | "ERROR";

export type InsightRow = {
  id: string;
  readableId: string;
  name: string;
  severity: string;
  status: string;
  confidence: number | null;
  created: string;
  entity: { type: string; value: string };
  signalCount: number;
  summary: string;
};

export type Signal = {
  id: string;
  name: string;
  stage: string;
  severity: number;
  time: string;
  summary: string;
  /** Plain values found on the signal's records, used to prefill context lookups. */
  ips: string[];
  hosts: string[];
  users: string[];
  /**
   * Free text from the signal's records (e.g. an app name or an email
   * subject). Attacker-controllable: the agent treats it as untrusted data.
   */
  details: string[];
};

export type InsightDetail = InsightRow & { mitre: string[]; signals: Signal[] };

export type Triage = {
  id: string;
  verdict: Verdict;
  recommendedSeverity: string | null;
  keyEvidence: {
    title: string;
    reasoning: string;
    signals: { title: string; summary: string; rootCause: string; verdict: string }[];
  }[];
};

export type Comment = { id: string; author: string; time: string; body: string };

// ── Raw shapes (only the fields we read) ────────────────────────────────────

type RawInsight = {
  id: string;
  readableId: string;
  name: string;
  severity: string;
  status?: { displayName?: string; name?: string } | string;
  confidence?: number | null;
  created: string;
  summary?: string | null;
  description?: string | null;
  entity: { entityType: string; value: string };
  tags?: string[];
  signals?: {
    id: string;
    name: string;
    stage: string;
    severity: number;
    timestamp: string;
    summary?: string;
    description?: string;
    allRecords?: Record<string, unknown>[];
  }[];
};

type RawTriage = {
  id: string;
  verdict: Verdict;
  recommendation?: { severity?: string | null } | null;
  keyEvidences?: {
    title: string;
    reasoning: string;
    signalAnalyses?: { title: string; summary: string; rootCause: string; verdict: string }[];
  }[];
};

// ── Mapping ─────────────────────────────────────────────────────────────────

const statusName = (s: RawInsight["status"]) =>
  typeof s === "string" ? s : (s?.displayName ?? s?.name ?? "unknown");

function row(i: RawInsight): InsightRow {
  return {
    id: i.id,
    readableId: i.readableId,
    name: i.name,
    severity: i.severity,
    status: statusName(i.status),
    confidence: typeof i.confidence === "number" ? i.confidence : null,
    created: i.created,
    entity: { type: i.entity.entityType.replace(/^_/, ""), value: i.entity.value },
    signalCount: i.signals?.length ?? 0,
    summary: i.summary ?? i.description ?? "",
  };
}

const uniq = (xs: unknown[]) => [...new Set(xs.filter((x): x is string => typeof x === "string" && x !== ""))];

// ── Calls ───────────────────────────────────────────────────────────────────

/**
 * DECISION: the queue asks Sumo for open Insights only. Closed ones are done
 * work, and each queue row costs two more Sumo calls (triage and comments).
 * "Not closed" rather than a list of open statuses, so a status Sumo adds
 * later still shows up.
 */
const OPEN_ONLY = encodeURIComponent('-status:"closed"');

async function fetchInsights(limit: number): Promise<InsightRow[]> {
  const res = await sec<{ data: { objects: RawInsight[] } }>(`/insights?limit=${limit}&q=${OPEN_ONLY}`);
  return (res?.data.objects ?? []).map(row);
}

async function fetchInsight(id: string): Promise<InsightDetail> {
  const res = await sec<{ data: RawInsight }>(`/insights/${encodeURIComponent(id)}`);
  const i = res!.data;
  return {
    ...row(i),
    mitre: (i.tags ?? [])
      .filter((t) => t.startsWith("_mitreAttack"))
      .map((t) => t.replace(/^_mitreAttack(Tactic|Technique):/, "")),
    signals: (i.signals ?? [])
      .map((s) => {
        const recs = s.allRecords ?? [];
        return {
          id: s.id,
          name: s.name.replace(/^SOC Demo - /, ""),
          stage: s.stage,
          severity: s.severity,
          time: s.timestamp,
          summary: s.summary ?? s.description ?? "",
          // IPs from the record fields, plus any IPv4 written in a record's
          // description (e.g. the C2 address in an EDR "beacon to" line).
          ips: uniq(
            recs.flatMap((r) => [
              r.srcDevice_ip,
              r.dstDevice_ip,
              ...(typeof r.description === "string" ? (r.description.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? []) : []),
            ]),
          ),
          hosts: uniq(recs.map((r) => r.device_hostname ?? r.srcDevice_hostname)),
          users: uniq(recs.map((r) => r.user_username)),
          details: uniq(recs.map((r) => (typeof r.description === "string" ? r.description.slice(0, 500) : null))).slice(0, 5),
        };
      })
      .sort((a, b) => a.time.localeCompare(b.time)),
  };
}

async function fetchTriage(id: string): Promise<Triage | null> {
  const res = await sec<{ data: { triage: RawTriage | null } }>(`/insights/${encodeURIComponent(id)}/triage`, {}, true);
  const t = res?.data.triage;
  if (!t) return null;
  return {
    id: t.id,
    verdict: t.verdict,
    recommendedSeverity: t.recommendation?.severity ?? null,
    keyEvidence: (t.keyEvidences ?? []).map((e) => ({
      title: e.title,
      reasoning: e.reasoning,
      signals: (e.signalAnalyses ?? []).map((s) => ({
        title: s.title.replace(/^SOC Demo - /, ""),
        summary: s.summary,
        rootCause: s.rootCause,
        verdict: s.verdict,
      })),
    })),
  };
}

type RawComment = { id: string; author?: { username: string }; timestamp: string; body: string };
const comment = (c: RawComment): Comment => ({ id: c.id, author: c.author?.username ?? "unknown", time: c.timestamp, body: c.body });

async function fetchComments(id: string): Promise<Comment[]> {
  const res = await sec<{ data: { comments: RawComment[] } }>(`/insights/${encodeURIComponent(id)}/comments`);
  return (res?.data.comments ?? []).map(comment).sort((a, b) => a.time.localeCompare(b.time));
}

// ── Cached reads ────────────────────────────────────────────────────────────
//
// In a production build an error thrown inside "use cache" reaches the caller
// as a generic error, without HttpError's status or Sumo's message. So when
// the cached call fails, call Sumo once more directly: that either recovers
// from a transient Sumo error or throws the real HttpError for the route.

let cacheErrorLogged = false;

async function cached<T>(viaCache: () => Promise<T>, direct: () => Promise<T>): Promise<T> {
  try {
    return await viaCache();
  } catch (err) {
    // Usually a Sumo error (the direct call reports it). Log the first one per
    // instance so a broken cache layer can't hide behind the fallback.
    if (!cacheErrorLogged) {
      cacheErrorLogged = true;
      console.warn(`[soc-buddy] cached Sumo read failed, calling Sumo directly: ${err instanceof Error ? err.message : String(err)}`);
    }
    return direct();
  }
}

async function cachedInsights(limit: number) {
  "use cache: remote";
  cacheLife({ revalidate: 30, expire: 600 });
  cacheTag("insights");
  return fetchInsights(limit);
}

async function cachedInsight(id: string) {
  "use cache: remote";
  cacheLife({ revalidate: 30, expire: 600 });
  cacheTag(`insight-${id}`);
  return fetchInsight(id);
}

async function cachedTriage(id: string) {
  "use cache: remote";
  cacheTag(`triage-${id}`);
  const t = await fetchTriage(id);
  // A triage still running (or not started) is re-checked soon. A finished one
  // gets the same 30 s as the other reads: Sumo can re-triage an Insight, and
  // a 5-minute window let a withdrawn verdict outlive Sumo's own state.
  const settled = t && t.verdict !== "IN_PROGRESS" && t.verdict !== "NOT_STARTED";
  cacheLife(settled ? { revalidate: 30, expire: 86_400 } : { revalidate: 15, expire: 60 });
  return t;
}

async function cachedComments(id: string) {
  "use cache: remote";
  cacheLife({ revalidate: 30, expire: 600 });
  cacheTag(`comments-${id}`);
  return fetchComments(id);
}

export const listInsights = (limit = 25) => cached(() => cachedInsights(limit), () => fetchInsights(limit));
export const getInsight = (id: string) => cached(() => cachedInsight(id), () => fetchInsight(id));
/** Sumo's AI triage, or null if Sumo hasn't triaged this Insight. */
export const getTriage = (id: string) => cached(() => cachedTriage(id), () => fetchTriage(id));
export const getComments = (id: string) => cached(() => cachedComments(id), () => fetchComments(id));

/**
 * Uncached reads, for decisions that act on the customer's systems.
 * Containment checks Sumo's verdict as it is now, never a cached copy.
 */
export const getInsightNow = fetchInsight;
export const getTriageNow = fetchTriage;

export async function addComment(id: string, body: string): Promise<Comment> {
  const res = await sec<{ data: RawComment }>(`/insights/${encodeURIComponent(id)}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
  // The writer (and anyone else) must see the new comment now, not a cached list.
  revalidateTag(`comments-${id}`, { expire: 0 });
  return comment(res!.data);
}

/**
 * Link to the Insight in the Sumo UI. The UI host is the API host with
 * "api." swapped for "service." (US1: service.sumologic.com); override with
 * SUMO_UI_URL if your deployment differs.
 */
export function insightUrl(readableId: string) {
  const ui =
    process.env.SUMO_UI_URL?.replace(/\/+$/, "") ??
    config().base.replace("://api.", "://service.");
  return `${ui}/sec/insight/${encodeURIComponent(readableId)}`;
}
