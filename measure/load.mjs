/**
 * Server latency, AWS vs Vercel, same code (one commit) on both.
 *
 *   node measure/load.mjs            all warm scenarios, both platforms
 *   node measure/load.mjs cold       one request per endpoint (run after 20+ min idle)
 *
 * Scenarios (no writes, no model calls, gentle on Sumo):
 *  - session:      app GET /api/session, signed in. Platform + auth only, no upstream calls.
 *  - agent-health: agent GET /health. Platform only.
 *  - insights:     app GET /api/insights, signed in, 1 at a time, one every 3 s.
 *                  Realistic, but most of the time is Sumo's API, the same for both.
 *                  Each request makes ~27 Sumo calls, so it stays slow to respect
 *                  Sumo's API rate limits (a 429 there would be Sumo, not hosting).
 *
 * Platforms alternate step by step so neither always runs first or later in
 * the day. Times are from this machine: network distance is part of every
 * number, for both. Results go to measure/results/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { sessionCookie, TARGETS } from "./session.mjs";

const PLATFORMS = ["vercel", "aws"];

const SCENARIOS = [
  { name: "session", url: (t) => `${t.app}/api/session`, auth: true, warmup: 10, steps: [[1, 100], [10, 300], [50, 500]] },
  { name: "agent-health", url: (t) => `${t.agent}/health`, auth: false, warmup: 10, steps: [[1, 100], [10, 300], [50, 500]] },
  { name: "insights", url: (t) => `${t.app}/api/insights`, auth: true, warmup: 2, steps: [[1, 10]], paceMs: 3000 },
];

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

async function one(url, headers) {
  const t0 = performance.now();
  try {
    const r = await fetch(url, { headers, redirect: "manual" });
    const ttfb = performance.now() - t0;
    await r.arrayBuffer();
    return { ok: r.status === 200, status: r.status, ttfb, total: performance.now() - t0 };
  } catch (err) {
    return { ok: false, status: 0, error: String(err), ttfb: NaN, total: performance.now() - t0 };
  }
}

async function step(url, headers, concurrency, total, paceMs = 0) {
  const results = [];
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        next++;
        results.push(await one(url, headers));
        if (paceMs) await new Promise((r) => setTimeout(r, paceMs));
      }
    }),
  );
  const wall = (performance.now() - t0) / 1000;
  const ok = results.filter((r) => r.ok);
  const ttfb = ok.map((r) => r.ttfb).sort((a, b) => a - b);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  return {
    concurrency,
    requests: total,
    errors: results.length - ok.length,
    statuses,
    rps: +(total / wall).toFixed(1),
    ttfbMs: ttfb.length
      ? { p50: +pct(ttfb, 50).toFixed(1), p90: +pct(ttfb, 90).toFixed(1), p95: +pct(ttfb, 95).toFixed(1), p99: +pct(ttfb, 99).toFixed(1), max: +ttfb.at(-1).toFixed(1) }
      : null,
  };
}

async function headersFor(platform, auth) {
  return auth ? { cookie: await sessionCookie(platform) } : {};
}

async function warm() {
  const out = [];
  for (const s of SCENARIOS) {
    for (const [concurrency, total] of s.steps) {
      for (const p of concurrency % 2 ? PLATFORMS : [...PLATFORMS].reverse()) {
        const url = s.url(TARGETS[p]);
        const headers = await headersFor(p, s.auth);
        for (let i = 0; i < s.warmup; i++) await one(url, headers);
        const r = await step(url, headers, concurrency, total, s.paceMs);
        out.push({ scenario: s.name, platform: p, ...r });
        const t = r.ttfbMs;
        console.log(
          `${s.name.padEnd(13)} ${p.padEnd(6)} c=${String(concurrency).padEnd(3)} n=${String(total).padEnd(4)}` +
            (t ? ` p50 ${t.p50}  p95 ${t.p95}  p99 ${t.p99}  max ${t.max} ms` : " no successful responses") +
            `  ${r.rps} req/s  errors ${r.errors}`,
        );
      }
    }
  }
  return out;
}

async function cold() {
  const out = [];
  for (const s of SCENARIOS) {
    for (const p of PLATFORMS) {
      const r = await one(s.url(TARGETS[p]), await headersFor(p, s.auth));
      out.push({ scenario: s.name, platform: p, cold: true, status: r.status, ttfbMs: +r.ttfb.toFixed(1) });
      console.log(`${s.name.padEnd(13)} ${p.padEnd(6)} first request after idle: ${r.ttfb.toFixed(0)} ms (HTTP ${r.status})`);
    }
  }
  return out;
}

const mode = process.argv[2] === "cold" ? "cold" : "warm";
const started = new Date().toISOString();
const results = mode === "cold" ? await cold() : await warm();
const dir = new URL("./results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`${started.replace(/[:.]/g, "-")}-load-${mode}.json`, dir);
writeFileSync(file, JSON.stringify({ mode, started, targets: TARGETS, results }, (k, v) => (k === "secretVar" ? undefined : v), 2));
console.log(`\nsaved ${file.pathname}`);
