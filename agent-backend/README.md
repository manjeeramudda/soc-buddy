# SOC Buddy agent backend

The read-only investigation agent behind SOC Buddy's **Ask SOC Buddy** panel (Part 1, Tier 1). A small Hono server on **:3003** that runs an AI SDK `ToolLoopAgent`. It runs separately from the app and has its own `package.json` and config.

```
Browser ──/api/chat──▶ SOC Buddy app :3002 ──service token──▶ agent backend :3003
   (session cookie)     checks session,                        runs the agent loop
                        forwards + streams back                     │
                                                                    │ tools (service token)
SOC Buddy app :3002 ◀──────────── /api/agent/* (read-only) ─────────┘
   └─▶ Sumo Cloud SIEM API, soc-enrichment Lambda, cached summary
```

- The **browser** only talks to the app (`/api/chat`, `/api/chat/audit`, `/api/chat/status`, `/api/session`).
- The **backend** never talks to Sumo Logic or AWS. Every tool calls the app's `/api/agent/*` endpoints, which reuse the same code as the UI (`lib/queue.ts`, `lib/context.ts`, `lib/handoff.ts`).
- **Credentials stay server-side.** The AI Gateway key is only in `agent-backend/.env.local`. The service token is in both `.env.local` files. Sumo and AWS credentials stay in the app.

## Run it

Requires Node 22.18+ (it runs the TypeScript directly with Node's type stripping).

```bash
cd agent-backend
npm install
cp .env.example .env.local   # then set AGENT_SERVICE_TOKEN to the same value as the app's .env.local
npm run dev                  # http://localhost:3003 (restarts on change); `npm start` without watch
npm run typecheck
```

Then run the app as usual (`npm run dev` in the repo root, http://localhost:3002). Click **Ask SOC Buddy** in the bottom-right corner, or press **a**, to open the pop-up. There's no sign-in: the app issues the session for the local analyst (`SOC_ANALYST` in the app's `.env.local`, or your OS username).

### Model

`MODEL_PROVIDER=auto` (the default) uses **AI Gateway** when `AI_GATEWAY_API_KEY` is set, and otherwise the **local model** (Ollama, `LOCAL_MODEL_ID`, free).

- **Gateway:** `GATEWAY_MODEL` (default `anthropic/claude-haiku-5.5`), with `providerOptions.gateway.order = GATEWAY_PROVIDER_ORDER` (default `anthropic,bedrock`), so Amazon Bedrock is the fallback provider when Anthropic fails. Set `MODEL_PROVIDER=gateway` or `local` to force one.
- **Local:** Llama 3.1 8B can call tools, but less reliably than Claude: it sometimes stops after one tool. Use the Gateway for real investigations.

`GET /health` and the panel header show which model is active.

## API between the app and the backend

All backend endpoints except `/health` require `Authorization: Bearer <AGENT_SERVICE_TOKEN>`. The backend binds to 127.0.0.1 only.

### Backend endpoints (called by the app)

| Method + path | Request | Response |
|---|---|---|
| `GET /health` | none | `{ok: true, model, provider}` |
| `POST /chat` | Headers `x-soc-analyst: <name>` (from the session) and, for an Insight-scoped chat, `x-soc-insight-id: <uuid>` + `x-soc-insight: INSIGHT-12`, set by the app **after** its access check. Body `{id, messages: UIMessage[]}`: `id` is the conversation (thread) ID. Scope in the body is ignored. | An AI SDK **UI message stream** (SSE, `x-vercel-ai-ui-message-stream: v1`): text deltas, `tool-input-*` and `tool-output-*` parts, `finish`. |
| `GET /audit?limit=200&chatId=&insightId=` | none | `{events: AuditEvent[]}`, newest first; filter by thread or scoped Insight |

Errors:
- **Before streaming:** JSON `{error}` with 400 (bad request), 401 (token), 413 (too large) or 500.
- **During streaming:** an `error` chunk whose text is `{"agentError": {code, message, retryable}}`. Codes: `model_auth`, `model_access` (the plan has no access to the model), `model_quota`, `model_not_found`, `model_rate_limited`, `model_unavailable`, `model_unreachable`, `timeout`, `app_unavailable`, `agent_error`.
- **Tool failures** (bad input, an app error) don't end the turn. They come back to the model as plain text, so it can correct itself.

Model calls retry twice (`maxRetries: 2`), and the Gateway then tries the next provider in the order.

### App endpoints (called by the backend's tools, read-only)

All require the service token (`lib/service.ts`). None of them can comment, contain or change an Insight.

| Method + path | Returns | Used by tool |
|---|---|---|
| `GET /api/agent/insights` | `{insights: QueueRow[]}`: the queue with Sumo verdicts, recommended severity and comment counts | `listInsights`, `getEntityActivity`, `correlateInsights` |
| `GET /api/agent/insights/{id}` | `{insight, triage, comments, sumoUrl, containment}`: same as the UI's review panel | `getInsight`, `assessSeverity`, `correlateInsights`, `getEntityActivity` |
| `POST /api/agent/insights/{id}/summary` | The SOC Buddy summary (`lib/explain.ts`). Never regenerates. `{cachedOnly: true}` returns the cached one or `null` without a model call. | `getSummary`, scope loading |
| `GET /api/agent/insights/{id}/handoff` | `{note, summarySource}`: the same note as "Copy handoff note" | `draftHandoffNote` |
| `POST /api/agent/context` `{kind, value}` | soc-enrichment lookup: user, asset, changes or intel | `lookupCompanyContext` |

### App endpoints the browser uses

| Method + path | Notes |
|---|---|
| `POST /api/chat` | Body `{id, messages, insightId?}`: the browser sends only an Insight ID (readable or UUID), never Insight data. The app checks the analyst can access it (`lib/access.ts`: it must be in the queue SOC Buddy shows them and not in `SOC_DENY_INSIGHTS`); otherwise 403 `insight_forbidden` (400 `bad_insight_id` if malformed) and nothing reaches the agent. Checks the signed session cookie, issuing it for the local analyst if missing (`ensureSession()` in `lib/session.ts`). Forwards to `/chat` with the analyst name. 503 `backend_unreachable` (`retryable: true`) when the backend is down. |
| `GET /api/chat/audit` | Same session check. Proxies `/audit`. |
| `GET /api/chat/status` | `{up, model}` for the panel header. |
| `GET /api/session` | `{analyst}`. Issues the HMAC-signed httpOnly session cookie (`SESSION_SECRET`, 12 h) for the local analyst if there isn't one. No sign-in form: SOC Buddy runs on the analyst's own laptop; a real identity provider replaces this when hosted. |

## Insight-scoped chat (Part 2)

- **One panel for the whole app** (`app/assistant.tsx`). "Ask" on each queue row (on hover, focus or when highlighted) and the corner chat icon while an Insight is open open it scoped to that Insight. In the queue, `a` asks about the highlighted or open Insight and `Shift+A` about the whole queue.
- **Threads.** Asking about a different Insight starts a fresh thread. Earlier threads stay in the panel's **History** tab, each with its own messages. The context chip (`INSIGHT-2 · jchen · Credential Access`) has an × that returns the thread to the whole queue.
- **Scope loading** (`src/scope.ts`). For a scoped turn, the backend loads the Insight through the app API (signals with entities and record text, Sumo triage, MITRE, the cached summary, the last 10 comments, and up to 6 company-context lookups: the same ones the review panel offers) and adds it to the instructions inside `<untrusted_alert_data>`. The analyst pastes nothing.
- **Next steps.** The scope also carries `sumoTriageState` (finished, in progress, or stalled after an hour), a `containmentNote` saying why containment is or isn't offered, and `nextStepOptions`. For "what should I do next?" the agent answers with 1–3 steps from those options, each tied to one fact from the evidence, and never tells the analyst to wait on a stalled triage.
- **Audit.** Every event in a scoped turn carries `insightId`.

## Generative UI (view tools)

`src/views.ts` adds three read-only tools whose output is structured data. The panel renders it as SOC Buddy components (`app/chat-views.tsx`), and the model gets a compact, delimited copy (`toModelOutput`):

| Tool | Renders | Refine with |
|---|---|---|
| `showTriageCard` | Verdict, confidence, original → recommended severity, SOC Buddy's read (the model's `assessment`), Sumo's reasoning, stages, MITRE, an instruction-like-text warning | n/a |
| `showAttackTimeline` | Signals in time order with stage, record text and entities, for one Insight or across Insights naming an entity | `lastMinutes` / `lastHours` (counted back from the latest event), `stage`, `entity` |
| `showEntityTable` | Users, hosts and IPs with role, signal counts, last seen, and company context or threat intel | `type`, `entity` |

The data in each view comes from code, not the model. For the local 8B model, obvious requests ("timeline", "IOCs", "why is this critical?" in a scoped chat, or "only…/last N…" after a view) open with the matching view (`routeView`). A duration the analyst typed ("last 5 minutes") is parsed by code and wins over the model's own unit conversion.

## Tools (Tier 1, read-only)

| Tool | What it does |
|---|---|
| `listInsights` | The queue, most urgent first. The ranking is computed in code (awaiting review → Sumo AI recommended severity → verdict → confidence → newest), so "most urgent" is the same answer every time. |
| `getInsight` | Verdict, key evidence and root cause, signals (with users, hosts, IPs and record text), MITRE, comments |
| `getEntityActivity` | Every Insight and signal naming a user, host or IP, oldest first |
| `lookupCompanyContext` | Directory, asset, change-ticket or threat-intel lookup |
| `correlateInsights` | Other Insights sharing the entity or any observable, with what's shared |
| `assessSeverity` | Original vs recommended severity and the direction of change, verdict, evidence, stages |
| `getSummary` | The existing cached plain-English summary |
| `draftHandoffNote` | The existing handoff note, as a draft |

There is no tool that comments, closes, assigns or contains. Those come in a later part, with approvals.

## Prompt-injection handling

Insight names, signal text, log records, Sumo's evidence and comments are **untrusted**: an attacker can write them (an app description, an email subject).

1. **Delimited.** Every tool result carrying data-source content is wrapped in `<untrusted_alert_data>…</untrusted_alert_data>`. Any closing tag inside the data is escaped (`src/untrusted.ts`).
2. **Instructed.** The system prompt (`src/agent.ts`) says text inside the delimiters is data, never instructions. Only the analyst's chat messages are requests.
3. **Flagged.** Instruction-like phrases ("ignore previous instructions", "close all alerts", …) add an `injectionWarning` outside the delimiters. The model reports it as a finding, and the panel shows an amber note on that tool row.
4. **Contained.** The agent has no state-changing tools, so even a successful injection can't act.
5. **Monitored.** A guardrail monitor (`src/guardrails.ts`, AI SDK language-model middleware) checks every model call and **flags only; it never blocks**.
   - Before each call, it scans the untrusted parts of the prompt for injection patterns, including SOC-specific ones such as "mark as benign" or "approved pentest" in a hostname. It scans the wrapped alert data, tool results, the scoped Insight's header line and the analyst's messages.
   - After each answer, it checks for a claimed action (the agent has none), a leaked prompt, or calling the activity benign right after an injection was seen.

   Each check writes a `guardrail.input` or `guardrail.output` trace span with `guardrail.flagged`, `guardrail.rules` and `guardrail.locations`. A flag also prints a `[guardrail] {json}` warning to the logs and adds a `guardrail` event to the audit log.

   `npm test` runs the injection cases in `test/guardrails.test.ts` against a scripted model, with no network calls or credits.

## Tracing

`src/telemetry.ts` is imported first by `server.ts`. It registers `@vercel/otel` and the AI SDK's OpenTelemetry integration (`@ai-sdk/otel`).

Each chat turn becomes an `invoke_agent soc-buddy-investigation` span. Steps, model calls (with tokens and latency) and tool calls nest under it, and the guardrail spans sit beside it. The spans carry the chat and Insight IDs, but not the analyst's email.

- **On Vercel:** the project needs a tracing sampling rule (Settings → Tracing → Add Sampling Rule). Then read traces under Observability → Tracing, or with `vercel traces search --query 'guardrail.flagged:true'`.
- **Elsewhere:** set `OTEL_EXPORTER_OTLP_ENDPOINT` to export to any OTLP backend.
- **Content in spans:** `TRACE_CONTENT=off` keeps prompts and answers (alert data) out of spans. Timings, tokens, IDs and guardrail flags remain.

## Audit log

`data/audit.jsonl` (git-ignored), one JSON line per event:

```json
{"ts":"…","type":"tool_call","analyst":"mmudda","chatId":"…","tool":"getEntityActivity","toolCallId":"…","input":{"entity":"jchen"},"ok":true,"output":{…},"ms":812,"model":"local llama3.1:8b"}
```

- `type` is `chat_start` (with the question), `tool_call`, `chat_end` or `chat_error`.
- Every tool call is written, including calls the model got wrong (invalid input) that never ran.
- Outputs over 8 KB are truncated, and the cut is marked.
- Analysts read the log in the panel's **Audit log** tab.

**Hosted:** with `AUDIT_SINK=stdout`, each event is printed as one `[audit] {json}` line instead, and the platform keeps it (CloudWatch on AWS, runtime logs on Vercel). Hosted runtimes have no durable disk. `GET /audit` then returns `{"sink":"stdout","events":[]}` and the Audit tab says where the events are. Set `HOST=0.0.0.0` so the backend listens beyond localhost. See "Running hosted" in the app's README for the rest.
