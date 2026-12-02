# SOC Buddy architecture (current flow)

SOC Buddy runs on an analyst's laptop. It reads the analysis Sumo Logic Cloud SIEM already did, adds company context from the customer's AWS Lambdas, and lets the analyst comment or contain. It makes **one model call per Insight**, a cached plain-English summary, and never re-investigates.

## System view

```mermaid
flowchart LR
  analyst(["SOC analyst"]) --> ui

  subgraph laptop["Analyst laptop · localhost"]
    direction TB
    ui["SOC Buddy UI<br/>queue + review flyout"]
    routes["SOC Buddy server · Next.js on :3002<br/>route handlers + lib/actions.ts rules"]
    sumoA["lib/sumo.ts"]
    awsA["lib/aws.ts"]
    explain["lib/explain.ts<br/>1 cached model call"]
    ollama["Ollama · Llama 3.1 8B"]
    ui -- "JSON over localhost" --> routes
    routes --> sumoA
    routes --> awsA
    routes --> explain
    explain -- "OpenAI-compatible API" --> ollama
  end

  subgraph sumo["Sumo Logic · US1"]
    direction TB
    sources["5 HTTP sources<br/>okta · o365 · edr · proxy · vpn"]
    parse["Parser + FER"]
    siem["Cloud SIEM rules<br/>Signals → Insights"]
    triage["AI SOC Analyst triage<br/>verdict · evidence · root cause"]
    api["Cloud SIEM API · /api/sec/v1"]
    sources --> parse --> siem --> triage --> api
  end

  subgraph aws["Customer AWS · us-east-1"]
    direction TB
    enrich["Lambda soc-enrichment<br/>read-only context"]
    respond["Lambda soc-response<br/>containment"]
    ddb[("DynamoDB soc-actions")]
    respond --> ddb
  end

  bedrock["Amazon Bedrock · Claude<br/>planned"]

  sumoA -- "read Insights, triage, comments<br/>write comments" --> api
  awsA -- "Invoke" --> enrich
  awsA -- "Invoke" --> respond
  explain -. "EXPLAIN_PROVIDER=bedrock" .-> bedrock

  classDef planned stroke-dasharray: 5 5;
  class bedrock planned;
```

**What crosses each boundary:**

| From → to | Calls | Writes? |
|---|---|---|
| Browser → SOC Buddy server | JSON over HTTP on localhost. Secrets never reach the browser. | — |
| Credentials | Sumo access ID/key from `.env.local` (Basic auth); AWS from the local `personal` profile (default credential chain) | — |
| Server → Sumo Cloud SIEM API | `GET /insights`, `GET /insights/{id}`, `GET /insights/{id}/triage`, `GET` + `POST /insights/{id}/comments` | Comments only (never status or assignee) |
| Server → `soc-enrichment` Lambda | `{action: user\|asset\|changes\|intel, value}` | No |
| Server → `soc-response` Lambda | `{type, target, idempotencyKey, requestedBy, runId, detail}` | Yes, one row per idempotency key |
| Server → Ollama (Bedrock later) | Sumo's triage text and the allowed next steps in; 2–3 plain sentences out | No |

## Request flows

### Open the queue and review an Insight

```mermaid
sequenceDiagram
  autonumber
  actor A as Analyst
  participant UI as SOC Buddy UI
  participant S as SOC Buddy server
  participant SIEM as Sumo Cloud SIEM API
  participant M as Ollama (Llama 3.1 8B)

  A->>UI: Open localhost:3002
  UI->>S: GET /api/insights
  par for each Insight
    S->>SIEM: GET /insights
    S->>SIEM: GET /insights/{id}/triage
    S->>SIEM: GET /insights/{id}/comments
  end
  S-->>UI: Insights + Sumo verdict + comment counts
  A->>UI: Click an Insight
  par
    UI->>S: GET /api/insights/{id}
    S->>SIEM: Insight, triage, comments
    S-->>UI: Signals timeline, key evidence, allowed actions
  and
    UI->>S: POST /api/insights/{id}/explain
    alt cached for this triage
      S-->>UI: Cached text, no model call
    else first view
      S->>SIEM: Insight + triage
      S->>M: Rewrite Sumo's conclusions, add no facts
      M-->>S: 2-3 sentences
      S-->>UI: SOC Buddy summary
    end
  end
```

### Company context, comment, containment

```mermaid
sequenceDiagram
  autonumber
  actor A as Analyst
  participant UI as SOC Buddy UI
  participant S as SOC Buddy server
  participant E as Lambda soc-enrichment
  participant R as Lambda soc-response
  participant D as DynamoDB soc-actions
  participant SIEM as Sumo Cloud SIEM API

  A->>UI: Click "Asset: FIN-WS-042"
  UI->>S: POST /api/context
  S->>E: Invoke {action: asset, value}
  E-->>S: criticality high, owner mpatel
  S-->>UI: Show inline

  A->>UI: Add comment
  UI->>S: POST /api/insights/{id}/comments
  S->>SIEM: POST /insights/{id}/comments
  SIEM-->>S: Saved comment
  S-->>UI: Shown immediately (Sumo's list lags a write)

  A->>UI: Isolate host, then Confirm
  UI->>S: POST /api/insights/{id}/contain
  S->>SIEM: Re-read Insight + triage
  S->>S: Allowed? entity is a host and verdict is MALICIOUS or SUSPICIOUS
  S->>R: Invoke {isolate_host, FIN-WS-042, key INSIGHT-3:isolate_host:FIN-WS-042}
  alt first time for this key
    R->>D: Conditional put
    R-->>S: ACT-..., replayed false
  else repeat
    R->>D: Read existing row
    R-->>S: Same ACT-..., replayed true
  end
  S->>SIEM: POST audit comment on the Insight
  S-->>UI: Action ID + audit comment
```

## Design choices in this flow

- **Sumo does the analysis.** SOC Buddy reads Sumo's AI triage instead of running its own investigation (compare with soc-agent-vercel's ~7 model calls per alert). The only model call rewrites Sumo's own conclusions. It's cached per triage, shared when two requests arrive at once, and falls back to Sumo's summary if the model is down.
- **No model chooses an action.** `lib/actions.ts` maps the entity type to the allowed actions, and only when Sumo says MALICIOUS or SUSPICIOUS. The server checks this again before invoking `soc-response`.
- **Safe to click twice.** The idempotency key is per Insight, action and target, and DynamoDB only accepts its first write. A repeat returns the original action and changes nothing.
- **Every action is recorded in Sumo.** Each containment writes an audit comment on the Insight with the action ID.
- **Secrets stay on the server.** The Sumo access key and AWS credentials come from `.env.local` and the local AWS profile. The browser only talks to localhost.
- **No durable workflow.** Every step is a single request and response, so nothing needs to survive a restart.

## Not in the current flow

- **Bedrock:** wired as `EXPLAIN_PROVIDER=bedrock`, waiting on Claude model access in the AWS account.
- **Deployment:** this runs locally. Hosting it would replace the local AWS profile with short-lived credentials (for example Vercel OIDC to an IAM role, as in soc-agent-vercel) and put a sign-in in front of the UI.

## Hosted demo vs production

For the AWS vs Vercel comparison, SOC Buddy runs hosted with env flags (see "Running hosted" in the README). Each shortcut is deliberate for a benchmark and would change in production:

| Demo choice | Why it's fine for the benchmark | In production |
|---|---|---|
| Auth0 sign-in with two test users and two roles (analyst comments; responder also contains) | Reviewers get credentials; writes are real but attributed and role-checked on the server | The customer's Okta or Entra as an Auth0 enterprise connection, per-analyst Insight access (the hook is in `lib/access.ts`), and an approval step for containment (Vercel Workflows) |
| Load tests sign in once as the analyst and never call contain or comment | Test traffic can't trigger containment or write to Sumo | Same; `SOC_READ_ONLY=1` stays as a kill switch that turns every write off |
| Audit log to stdout (`AUDIT_SINK=stdout`) | The platform keeps the logs | A durable, append-only store with retention (DynamoDB, or a pipeline into Sumo itself) |
| Summary cache in memory, per instance | It shows how differently the two platforms reuse instances | A shared cache keyed on the triage ID (Vercel Runtime Cache or ElastiCache) |
| Shared service token between the app and the agent | Two services with one owner | Private networking plus short-lived signed tokens |
