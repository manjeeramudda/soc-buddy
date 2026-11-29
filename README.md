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

To switch to Bedrock, set those two values and restart. The Bedrock path is written but not yet tested, because the account doesn't have Claude access yet.

## Code map

- `lib/sumo.ts`: Cloud SIEM adapter (Insights, triage, comments, Sumo link).
- `lib/aws.ts`: Lambda adapter (default AWS credential chain).
- `lib/explain.ts`: the single model call, with cache, in-flight dedupe and fallback.
- `lib/actions.ts`: containment mapping, shared by the UI and the server.
- `lib/glossary.ts`: the jargon decoder's terms and MITRE names.
- `app/api/**`: thin route handlers. Secrets stay on the server.
- `app/queue.tsx`, `app/flyout.tsx`: the console: a minimal take on soc-agent-vercel's design option A.

## Future enhancements

- **Auto-load who and what.** When an Insight opens, show a one-line identity and asset card (role, department, criticality) without a click. Lambda calls only, no model.
- **Why the severity changed.** One line on why Sumo's AI moved, say, LOW to CRITICAL, taken from Sumo's evidence and folded into the existing summary call.
- **Attack story strip.** A one-line chain at the top of the flyout, e.g. Phish reported 03:06 → Clicked 03:14 → Consented 03:15 → Mailbox read 03:27, built from the signals with short plain labels from the same summary call.

All data in the Sumo org and the Lambdas is fictional demo data.
