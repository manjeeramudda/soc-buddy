# SOC Buddy

A review console for **Sumo Logic Cloud SIEM** Insights. It shows the analysis Sumo already did and doesn't investigate again.

SOC Buddy is the lighter alternative to [soc-agent-vercel](https://github.com/manjeeramudda/soc-agent-vercel). That project's agent re-investigates every Insight: a durable workflow, about 7 model calls, Sumo searches and Lambda lookups. While building it, we found that Sumo's own **AI SOC Analyst** already triages each Insight, with a verdict, a recommended severity, and key evidence with root cause. SOC Buddy reads that triage instead of repeating it.

**Architecture:** see [docs/architecture.md](docs/architecture.md) for the system diagram and the request flows.

## What it does

| | Source | Model calls |
|---|---|---|
| Queue of Insights, awaiting-review count, verdict bar | Sumo Cloud SIEM API | 0 |
| **Sumo AI verdict**, recommended severity, key evidence, root cause | `GET /api/sec/v1/insights/{id}/triage` | 0 |
| Signals timeline and MITRE tags | `GET /api/sec/v1/insights/{id}` | 0 |
| **Company context**: User, Asset, Changes, Intel (one button per lookup) | `soc-enrichment` Lambda (AWS) | 0 |
| **SOC Buddy summary**: 2–3 plain sentences on what happened, why, and one allowed next step (adds no facts) | Rewrites Sumo's triage | **1 per Insight**, cached |
| **Jargon decoder**: hover or focus an underlined term (OAuth consent, C2, T1114…) for a one-line meaning | Built-in glossary, `lib/glossary.ts` | 0 |
| **Comment** on the Insight | `POST /api/sec/v1/insights/{id}/comments` | 0 |
| **Containment**: isolate host / disable user / revoke app grant | `soc-response` Lambda, then an audit comment in Sumo | 0 |
| **Copy handoff note**: verdict, summary, key evidence, actions taken, Sumo link, ready for Slack or a ticket | Built from what's on screen | 0 |
| **Open in Sumo** | Deep link to the Insight | 0 |
| **Keyboard triage**: `j`/`k` move (also between open Insights), `Enter` open, `e` evidence, `c` comment, `Esc` close, `1`–`3` tabs, `r` refresh, `?` help | In the browser | 0 |

**Design decisions:**
- **Built for a quick read, not a senior analyst's depth.** Sumo's triage is accurate but dense. SOC Buddy turns it into a short plain paragraph and explains jargon in place, so an analyst juggling many tools can understand an Insight in seconds.
- **No re-investigation.** The only model call rewrites Sumo's conclusions in plain words. It gets no tools and makes no decisions. It's cached per Sumo triage, so opening an Insight again costs nothing, and two opens at the same moment share one call. If the model is down, SOC Buddy shows Sumo's own summary instead.
- **Any next step in the summary can only come from what SOC Buddy offers.** The server passes in the allowed containment actions (from `lib/actions.ts`) plus "check company context" and "add a comment"; the model is told to choose only from those. It never invents a step.
- **The jargon decoder uses no model.** It's a fixed glossary of security terms plus MITRE ATT&CK tactic and technique names, so the meanings are the same every time.
- **Containment is a fixed mapping, not a model choice.**
  - A host entity gets **Isolate host**. A user entity gets **Disable user** and **Revoke app grant**; for the app grant, the analyst types the app name.
  - Buttons appear only when Sumo's verdict is MALICIOUS or SUSPICIOUS.
  - The server checks this again, so the UI can't be bypassed.
  - Each action uses an idempotency key per Insight, action and target. Clicking twice returns the original action and doesn't act again.
- **Comments are the only change SOC Buddy makes to an Insight.** It never changes status or assignee. Every containment action also writes an audit comment.
- **No Workflow SDK.** Every action is a single request and response, so there's nothing to make durable.

## SOC Buddy vs. the re-investigating agent

| | soc-agent-vercel (agent) | SOC Buddy |
|---|---|---|
| Who does the analysis | The agent: Sumo searches + Lambda + model reasoning | Sumo's AI SOC Analyst (already done) |
| Model calls per alert | ~7, plus tool calls | 1 (plain-English rewrite), cached |
| Time to first useful view | 20–60 s per run on a cloud model | under 1 s for Sumo's verdict; the rewrite follows (~12–20 s on local Llama) |
| Moving parts | Durable workflow, hooks, streaming | Route handlers |
| What it adds beyond Sumo | Its own verdict, company context, gated containment | Company context, gated containment, plain English |

## Run it locally

Requires Node 22+ and access to the Sumo trial org and the AWS account where `soc-enrichment` and `soc-response` are deployed (see soc-agent-vercel's `aws/template.yaml`).

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev                  # http://localhost:3002
```

It runs on port **3002**, so it can sit alongside soc-agent-vercel on port 3100. Port 3001 was already taken on the dev machine.

### The plain-English model

`EXPLAIN_PROVIDER` picks the model:

- `local` (default): [Ollama](https://ollama.com) on this machine, e.g. `LOCAL_MODEL_ID=llama3.1:8b`. Used for building and testing.
- `bedrock`: Claude on Amazon Bedrock through the same AWS profile. Set `BEDROCK_MODEL_ID` to a model your account has access to (request it in the Bedrock console under Model access, us-east-1).
- `gateway`: Vercel AI Gateway with `AI_GATEWAY_API_KEY`. `GATEWAY_MODEL` (default `anthropic/claude-haiku-5.5`) and `GATEWAY_PROVIDER_ORDER` (default `anthropic,bedrock`) match the agent backend, so the summary and the chat use the same model. The AI Gateway free tier has no Claude models: use `GATEWAY_MODEL=google/gemini-2.5-flash` with an empty `GATEWAY_PROVIDER_ORDER`. Free-tier requests are also rate-limited per model, which would distort concurrency tests.

To switch to Bedrock, set those two values and restart. The Bedrock path is written but not yet tested, because the account doesn't have Claude access yet.

## Running hosted (AWS or Vercel)

SOC Buddy is built for one analyst's laptop. A hosted deployment turns off what only works there. With none of these set, local behaviour is unchanged.

| Variable | App or agent | Hosted value | What it does |
|---|---|---|---|
| `SOC_HOSTED` | app | `1` | Hides the per-process "model calls today" counter (wrong across several instances) |
| `AUTH0_*`, `APP_BASE_URL` | app | see [Sign-in](#sign-in) | Required: with `SOC_HOSTED=1` and no Auth0, every route returns 500 rather than run open |
| `SOC_READ_ONLY` | app | unset (kill switch) | `1` turns off containment and Sumo comments for everyone: the routes return 403 and the UI hides them. `soc-enrichment` (read-only) still runs |
| `EXPLAIN_PROVIDER` | app | `gateway` | Hosted model instead of Ollama on this machine |
| `MODEL_PROVIDER` | agent | `gateway` | Same, for the agent |
| `AI_GATEWAY_API_KEY`, `GATEWAY_MODEL` | both | same values in both | One model for the summary and the chat |
| `AUDIT_SINK` | agent | `stdout` | Audit events go to the platform logs instead of `data/audit.jsonl` |
| `HOST` | agent | `0.0.0.0` | The agent listens beyond localhost |
| `AGENT_BACKEND_URL` / `APP_URL` | app / agent | the deployed URLs | How the app and the agent find each other |

AWS credentials: on AWS, the default credential chain picks up the function's IAM role with no change. On Vercel, the app needs OIDC federation to an IAM role (as in soc-agent-vercel's `lib/customer/aws.ts`).

## Sign-in

Hosted SOC Buddy signs users in through **Auth0**; roles decide what they can change. Identity comes only from the server-side session, never from the request.

| Role | Read the queue, summary, context, chat | Comment | Containment |
|---|---|---|---|
| `analyst` | yes | yes | no |
| `responder` | yes | yes | yes |

- `proxy.ts` mounts `/auth/login`, `/auth/callback` and `/auth/logout`, sends pages without a session to sign-in and answers API calls with 401. It's an optimistic check; each route handler calls `requireUser()` (`lib/session.ts`) and `can()` (`lib/roles.ts`) again.
- Containment records the responder's email as `requestedBy` in `soc-response`, and the audit comment in Sumo names them. Comments end with "(by <email> via SOC Buddy)", since Sumo shows the API key as the author.
- `/api/agent/*` is outside the proxy: the agent backend calls it with the service token. The agent sees the signed-in email in `x-soc-analyst`, so its audit log names the user.
- **Laptop without Auth0** (`AUTH0_DOMAIN` unset, `SOC_HOSTED` unset): the old silent session for the local analyst, with both roles.

Auth0 setup (dashboard):
1. Create a **Regular Web Application**. Allowed Callback URLs: `http://localhost:3002/auth/callback` plus each deployed URL's `/auth/callback`. Allowed Logout URLs: the same origins.
2. Under User Management, create roles `analyst` and `responder`, and two database users (one per role) for reviewers.
3. Add a **Post-Login Action** that puts the roles in the ID token:
   ```js
   exports.onExecutePostLogin = async (event, api) => {
     api.idToken.setCustomClaim("https://soc-buddy/roles", event.authorization?.roles ?? []);
   };
   ```
4. Set `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_SECRET` (`openssl rand -hex 32`) and `APP_BASE_URL` in `.env.local` or the platform's environment.

Passwordless email (a one-time code instead of a password):
1. **Authentication → Passwordless → Email**: keep the Code type, turn on **Disable Sign Ups**, save, and turn SOC Buddy on in its **Applications** tab.
2. Set `AUTH0_CONNECTION=email`. Every sign-in, including an expired session or a bookmark, then goes to the email-code screen. Auth0's default login page can't start a passwordless sign-in: with Username-Password turned off it fails with "no connections enabled for the client", and with it on it asks for a password. `/auth/login?connection=<name>` still picks another connection for one sign-in.
3. Add people with the Management API (the dashboard's Create User only lists database connections): `POST /api/v2/users` with `{"connection":"email","email":"...","email_verified":true}`. Then assign `analyst` or `responder` under User Management. A passwordless user is separate from a database user with the same email and needs its own role.
4. Once nobody signs in with a password, turn **Username-Password-Authentication** off for SOC Buddy.

Load tests sign in once as the analyst user and reuse that session cookie; they never call contain or comment.

## Code map

- `lib/sumo.ts`: Cloud SIEM adapter (Insights, triage, comments, Sumo link).
- `lib/aws.ts`: Lambda adapter (default AWS credential chain).
- `lib/explain.ts`: the single model call, with cache, in-flight dedupe and fallback.
- `lib/actions.ts`: containment mapping, shared by the UI and the server.
- `lib/auth0.ts`, `lib/roles.ts`, `proxy.ts`: sign-in, roles and the sign-in gate.
- `lib/glossary.ts`: the jargon decoder's terms and MITRE names.
- `app/api/**`: thin route handlers. Secrets stay on the server.
- `app/queue.tsx`, `app/flyout.tsx`: the console: a minimal take on soc-agent-vercel's design option A.

## Future enhancements

- **Auto-load who and what.** When an Insight opens, show a one-line identity and asset card (role, department, criticality) without a click. Lambda calls only, no model.
- **Why the severity changed.** One line on why Sumo's AI moved, say, LOW to CRITICAL, taken from Sumo's evidence and folded into the existing summary call.
- **Attack story strip.** A one-line chain at the top of the flyout, e.g. Phish reported 03:06 → Clicked 03:14 → Consented 03:15 → Mailbox read 03:27, built from the signals with short plain labels from the same summary call.

All data in the Sumo org and the Lambdas is fictional demo data.
