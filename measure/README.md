# Measuring SOC Buddy: AWS vs Vercel

The same commit runs on both platforms. Only the hosting differs.

| | AWS | Vercel |
|---|---|---|
| App (Next.js 16) | Amplify (`aws amplifygen3`), https://soc-buddy.amplify.app | Vercel, Fluid Compute, https://soc-buddy.vercel.app |
| Agent (Hono) | Lambda + Web Adapter, Function URL with streaming, 2 GB arm64 | Vercel, Fluid Compute, https://soc-buddy-agent.vercel.app |
| Region | us-east-1 | iad1 (Washington, D.C., next to us-east-1) |
| Same on both | Sumo org, `soc-enrichment`/`soc-response` Lambdas, AI Gateway model, Auth0 tenant and test users | |

## What we measure

1. **Page experience (lab Core Web Vitals)**: `node measure/lighthouse.mjs [runs] [mobile]`
   - Lighthouse 13.6 on the signed-in queue page, desktop by default (add `mobile` for Lighthouse's throttled mobile run), median of 5 runs. Both apps get a few warm-up requests first, so a cold start isn't in the first run (cold starts are measured separately).
   - Metrics: TTFB, FCP, LCP, Total Blocking Time (the lab stand-in for INP), CLS, Speed Index.
   - Since 2026-12-06 the page's frame is prerendered and the queue streams into the same response (Partial Prerendering), instead of loading from `/api/insights` after the JavaScript. The numbers below are from before that change. Before it, LCP did not include the Sumo wait: the largest element is part of the shell and is painted before the queue arrives. Speed Index (how fast the whole page fills in) does reflect it. Measured on Vercel before and after caching Sumo reads (2026-12-02): LCP 1,024 → 1,007 ms, Speed Index 667 → 460 ms.
2. **Server latency under load (warm)**: `node measure/load.mjs`
   - `session`: signed-in `GET /api/session` at concurrency 1, 10 and 50. No upstream calls, so it shows the platform and the auth check alone.
   - `agent-health`: the agent's `/health` at the same concurrency. Platform only.
   - `insights`: the real queue request, one at a time, one every 3 s. Kept slow to stay within Sumo's API limits. Since commit `8a560ec` the app caches Sumo's reads with `"use cache: remote"` (30 s, then refreshed in the background). On Vercel that uses the Runtime Cache, so warm requests mostly skip Sumo. On Amplify no shared cache was available at runtime (checked 2026-12-02), so every request still waits on Sumo. The difference is a platform capability, not the same work measured twice; report it as such.
   - p50/p90/p95/p99 time to first byte, throughput and errors. 10 warm-up requests are discarded first.
3. **Cold starts**: `node measure/load.mjs cold`, run after at least 20 minutes with no traffic. One request per endpoint, first-byte time.

## Keeping it fair

- **Same code:** both platforms deploy one commit. Vercel builds it from GitHub `main`; AWS deploys a clean `git archive` of it.
- **Same dependencies:** same Sumo org, Lambdas, model and identity provider, so their time is in both numbers.
- **Same client:** every run starts from the same machine, so network distance is in both numbers. Each platform's CDN edge is close (TCP connect about 6–8 ms to both).
- **Order:** platforms alternate step by step, so neither always runs first or later.
- **No side effects:** the scripts sign in as the analyst test user (session cookie made with Auth0's test helper and each platform's `AUTH0_SECRET`, kept in `measure/.env.local`, which git ignores). They never call comment, containment or the chat. The chat is left out because the AI Gateway free tier rate-limits each model, which would measure the limit, not the hosting.

## Limits

- The numbers above are lab data. Since 2026-12-06 both apps send the same real-user data (LCP, TTFB, INP, CLS, FCP) to CloudWatch RUM, app monitor `soc-buddy` in us-east-1 (`aws/rum.yaml`, `instrumentation-client.ts`). Compare the platforms by the `domain` field: soc-buddy.amplify.app vs soc-buddy.vercel.app.
- One client location; results from other regions may differ.
- Amplify's free Basic plan and Vercel's Hobby plan; paid tiers can change limits, not the architecture.
- Small samples. Treat differences of a few milliseconds as noise.
- Compression and CDN caching are each platform's defaults. On 2026-12-02 the new Amplify (`amplifygen3` CLI 2.43.1) served `/_next/static` JS and CSS without compression (about 1.04 MB vs 305 KB Brotli on Vercel) and every repeat request was `X-Cache: Miss from cloudfront`. The CLI has no setting for either (`app edit`, `cache` and `amplify.jsonc` were checked). Classic Amplify Hosting announced Brotli support, so this may change; re-check the headers before quoting results.

Raw results go to `measure/results/` (git-ignored).
