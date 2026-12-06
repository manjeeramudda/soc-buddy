/**
 * Lab Core Web Vitals, AWS vs Vercel: Lighthouse on the signed-in queue page.
 *
 *   node measure/lighthouse.mjs [runs=5] [mobile]
 *
 * Desktop only by default; pass "mobile" to add Lighthouse's throttled mobile
 * run. Both platforms in alternating order. Reports the
 * median of each metric. Lab data has no real users, so INP isn't available;
 * Total Blocking Time is its lab stand-in.
 *
 * The page's frame is prerendered and the queue (Sumo) streams into the same
 * response. Before 2026-12-06 the queue loaded from /api/insights after the
 * JavaScript; then LCP was a shell element painted before the queue arrived,
 * and only Speed Index reflected the Sumo wait.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionCookie, TARGETS } from "./session.mjs";

const RUNS = Number(process.argv[2] ?? 5);
const FORM_FACTORS = process.argv.includes("mobile") ? ["desktop", "mobile"] : ["desktop"];
const LIGHTHOUSE = "lighthouse@13.6.0";
const METRICS = {
  ttfb: "server-response-time",
  fcp: "first-contentful-paint",
  lcp: "largest-contentful-paint",
  tbt: "total-blocking-time",
  cls: "cumulative-layout-shift",
  si: "speed-index",
};

function lighthouse(url, cookie, formFactor) {
  // The cookie goes in a private temp file, not on the command line.
  const dir = join(tmpdir(), `lh-${process.pid}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const headers = join(dir, "headers.json");
  writeFileSync(headers, JSON.stringify({ Cookie: cookie }), { mode: 0o600 });
  try {
    const out = execFileSync(
      "npx",
      [
        "-y", LIGHTHOUSE, url,
        "--output=json", "--output-path=stdout", "--quiet",
        "--only-categories=performance",
        `--extra-headers=${headers}`,
        "--chrome-flags=--headless=new --incognito",
        ...(formFactor === "desktop" ? ["--preset=desktop"] : []),
      ],
      { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" },
    );
    const lhr = JSON.parse(out);
    const m = { score: Math.round((lhr.categories.performance.score ?? 0) * 100), finalUrl: lhr.finalDisplayedUrl };
    for (const [k, id] of Object.entries(METRICS)) m[k] = lhr.audits[id]?.numericValue ?? null;
    return m;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const median = (xs) => {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// Warm both platforms first, so an idle platform's cold start isn't in run 1.
// Cold starts are measured separately (load.mjs cold).
for (const p of ["vercel", "aws"]) {
  const headers = { cookie: await sessionCookie(p) };
  for (const path of ["/", "/api/insights"]) {
    for (let k = 0; k < 2; k++) await (await fetch(`${TARGETS[p].app}${path}`, { headers, redirect: "manual" })).arrayBuffer();
  }
}

const runs = [];
for (let i = 0; i < RUNS; i++) {
  for (const formFactor of FORM_FACTORS) {
    for (const p of i % 2 ? ["aws", "vercel"] : ["vercel", "aws"]) {
      const m = lighthouse(`${TARGETS[p].app}/`, await sessionCookie(p), formFactor);
      // A redirect to Auth0 means the cookie didn't sign in: that run measured the wrong page.
      if (!m.finalUrl.startsWith(TARGETS[p].app)) throw new Error(`${p}: ended on ${m.finalUrl}, not signed in`);
      runs.push({ run: i + 1, platform: p, formFactor, ...m });
      console.log(`run ${i + 1} ${formFactor.padEnd(7)} ${p.padEnd(6)} score ${m.score}  LCP ${m.lcp?.toFixed(0)} ms  TBT ${m.tbt?.toFixed(0)} ms  CLS ${m.cls?.toFixed(3)}  TTFB ${m.ttfb?.toFixed(0)} ms`);
    }
  }
}

console.log(`\nMedians of ${RUNS} runs`);
const summary = [];
for (const formFactor of FORM_FACTORS) {
  for (const p of ["vercel", "aws"]) {
    const rs = runs.filter((r) => r.platform === p && r.formFactor === formFactor);
    const row = { platform: p, formFactor, runs: rs.length, score: median(rs.map((r) => r.score)) };
    for (const k of Object.keys(METRICS)) row[k] = median(rs.map((r) => r[k]));
    summary.push(row);
    console.log(
      `${formFactor.padEnd(7)} ${p.padEnd(6)} score ${row.score}  TTFB ${row.ttfb?.toFixed(0)}  FCP ${row.fcp?.toFixed(0)}  LCP ${row.lcp?.toFixed(0)}  TBT ${row.tbt?.toFixed(0)}  SI ${row.si?.toFixed(0)} ms  CLS ${row.cls?.toFixed(3)}`,
    );
  }
}

const started = new Date().toISOString();
const dir = new URL("./results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`${started.replace(/[:.]/g, "-")}-lighthouse.json`, dir);
writeFileSync(file, JSON.stringify({ lighthouse: LIGHTHOUSE, runs: RUNS, summary, detail: runs }, null, 2));
console.log(`\nsaved ${file.pathname}`);
