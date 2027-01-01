# Multi-agent onboarding case reviewer

A prototype that reviews synthetic bank onboarding cases with several specialised agents, a deterministic policy gate,
and optional human review. It shows every step of the review live: which agent ran, what evidence it used, what it
returned, whether that was accepted, and why the case ended where it did.

**Synthetic data only. No real banking actions.** Every case, name, document, and identifier is made up. The system
records recommendations and synthetic outcomes; it never opens, refuses, or changes an account and never calls a
banking system. It is a decision-support prototype, **not a KYC/AML compliance system**, and makes no claim to meet any
regulatory standard.

For a step-by-step walkthrough of the app with screenshots, see the [user guide](USER_GUIDE.md).

## Contents

- [Setup and run](#setup-and-run)
- [Architecture](#architecture)
- [Agent responsibilities](#agent-responsibilities)
- [Workflow and orchestration approach](#workflow-and-orchestration-approach)
- [Assumptions](#assumptions)
- [Completed functionality](#completed-functionality)
- [Demo scenarios](#demo-scenarios)
- [Automated tests](#automated-tests)
- [Known limitations](#known-limitations)
- [Security considerations](#security-considerations)
- [How the solution would be productionised](#how-the-solution-would-be-productionised)
- [Increasing autonomy safely over time](#increasing-autonomy-safely-over-time)
- [Using a real model](#using-a-real-openai-compatible-model)

## Setup and run

You need Node.js 22.9 or later and a Neon Postgres database. No local Postgres or Docker is needed.

1. Link the directory to your Neon project and pull its connection strings into `.env.local`:

   ```sh
   neon link --project-id <project-id> --branch <branch>
   neon env pull            # writes DATABASE_URL (pooled) and DATABASE_URL_UNPOOLED (direct) to .env.local
   ```

   Without the Neon CLI, copy `.env.example` to `.env.local` and fill in the same two variables. `.env.local` is
   ignored by Git. The `LLM_*` variables are optional; without them the Recommendation Agent uses a deterministic stub
   (see [Using a real model](#using-a-real-openai-compatible-model)).

2. Install, migrate, seed, and run:

   ```sh
   npm install
   npm run db:migrate   # plain SQL migrations plus the LangGraph checkpoint tables (uses DATABASE_URL_UNPOOLED)
   npm run db:seed      # the synthetic demo cases; safe to re-run
   npm run dev:api      # API on http://127.0.0.1:3001
   npm run dev:web      # web app on http://localhost:5173; Vite proxies /api to 3001
   npm test             # API and web tests (see Automated tests)
   npm run typecheck
   ```

The API reads `.env.local` only at startup, so restart it after changing the model settings.

## Architecture

```mermaid
flowchart LR
    UI[React web app] -->|REST + SSE| API[Fastify API]
    API --> CASES[Case module]
    API --> EXEC[Execution module]
    EXEC -->|in-process| GRAPH[LangGraph supervisor]
    GRAPH --> AGENTS[Document, Identity, Risk agents<br/>deterministic code]
    GRAPH --> REC[Recommendation Agent<br/>OpenAI-compatible model or stub]
    GRAPH --> POLICY[Deterministic policy gate]
    CASES --> DB[(Neon Postgres:<br/>records, events, checkpoints)]
    EXEC --> DB
    GRAPH --> DB
```

A modular monolith in npm workspaces:

| Part | Technology | Contents |
|---|---|---|
| `packages/contracts` | Zod | Schemas and types shared by the API and the web app: cases, agent results, findings, events, policy, review |
| `apps/api` | Node.js, TypeScript, Fastify, `pg`, LangGraph.js | REST and SSE routes, the review workflow, agents, policy, model provider, SQL migrations, tests |
| `apps/web` | React 19, Vite, Tailwind CSS, React Router | Case list and forms, the live review page with its pipeline diagram, timeline, and review form |

Inside `apps/api/src`:

- `modules/cases`, `modules/executions`: routes and database access; `event-stream.ts` serves the live trace.
- `modules/orchestration`: the LangGraph workflow (the supervisor), attempts with retries and timeouts, the policy step,
  and startup recovery.
- `modules/agents`: one folder per agent, each with an input builder, an output schema, and the agent.
- `modules/policies`: the versioned policy rules.
- `providers/llm`: the OpenAI-compatible client, typed provider errors, and the concurrency limiter.
- `persistence`: the connection pool, migrations, seed data, and the LangGraph checkpointer.

The main design decisions are recorded as architecture decision records:

- **LangGraph.js rather than a hand-written state machine** ([ADR 0001](docs/adr/0001-langgraph-orchestration.md)):
  parallel branches, the join, and durable human-review interrupts come from the library. The cost is a second store
  to keep consistent, and a change to the graph's shape can break resuming old paused executions.
- **Checkpoints for graph position, Postgres records for the audit trail**
  ([ADR 0002](docs/adr/0002-checkpoints-plus-postgres-records.md)): if the two disagree, the Postgres records win.
- **In-process execution with no job queue** ([ADR 0003](docs/adr/0003-interrupted-execution-recovery.md)): simple to
  run, but a restart stops running reviews (see [Restart recovery](#restart-recovery)).

## Agent responsibilities

Agents never call each other and never write workflow state. Each receives a narrow input built by a pure function from
the frozen case snapshot, and returns a typed result that the supervisor validates before accepting it.

| Agent | Kind | Responsibility | Must not | Example findings |
|---|---|---|---|---|
| Document completeness | Deterministic code | Check that required documents are present (the declared identity document and a proof of address), not expired on the review date, and that mandatory extracted fields are filled in | Make the overall decision | `REQUIRED_DOCUMENT_MISSING`, `DOCUMENT_EXPIRED`, `MANDATORY_FIELD_EMPTY` |
| Identity consistency | Deterministic code | Compare name, date of birth, document number, and address across the application and documents, ignoring case, accents, punctuation, and spacing | Treat a mismatch as proof of fraud | `NAME_MISMATCH`, `DATE_OF_BIRTH_MISMATCH`, `IDENTITY_VALUE_AMBIGUOUS`, `IDENTITY_NOT_CORROBORATED` |
| Risk indicator | Deterministic code | Apply only the rules in a versioned configuration (`risk_rules.v1`) and report each as triggered, not triggered, or inconclusive | Invent rules or thresholds | `HIGH_RISK_JURISDICTION`, `POLITICALLY_EXPOSED_PERSON`, `RISK_RULE_INCONCLUSIVE` |
| Recommendation | Language model (or a deterministic stub) | Consolidate the accepted findings into `approve`, `reject`, or `manual_review`, with a rationale, unresolved issues, and the IDs of the findings it relies on | Introduce facts not in the findings, or execute any action | — |

Every finding carries evidence references (source and field path). The supervisor rejects any finding whose evidence
does not resolve to a real field in the snapshot, and any recommendation that cites a finding that was not accepted.

## Workflow and orchestration approach

The workflow is a **supervisor-controlled, shared-state graph** (LangGraph.js `StateGraph`). The supervisor decides
what runs, validates every result, and persists it. Agents only return results.

1. **Start.** `POST /api/cases/:caseId/executions` stores an immutable snapshot of the case, returns 202 with an
   `executionId`, and runs the workflow in the background inside the API process. Editing the case later never changes
   a running or finished review.
2. **Analysis, in parallel.** The three analysis agents run at the same time. Each writes only its own key in the graph
   state, so parallel branches never overwrite each other.
3. **Aggregate.** The graph joins once all three have finished. All three are mandatory: if any failed after its
   retries, the Recommendation Agent is skipped, and the failure goes to the policy gate rather than counting as a
   pass.
4. **Recommend.** The Recommendation Agent sees only the document types and the accepted findings.
5. **Policy gate.** A pure, versioned rule set (`policy.v1`) turns structured facts into reason codes, such as a
   missing mandatory document, a high-severity identity inconsistency, a high-risk indicator, a failed required agent,
   conflicting findings, or a recommendation that is not `approve`. It never reads the model's confidence or rationale.
   Only a proposed `approve` with no exception can progress without a person, so the model can make the gate stricter
   but never looser.
6. **Autonomy mode.**
   - *Human approval required:* the review always pauses for a person.
   - *Human review only on exception:* with no reason code, the execution ends `completed` with the synthetic outcome
     `eligible_for_automatic_progression`. Otherwise it pauses.

   A paused review is `waiting_for_review`. `POST /api/executions/:id/review` records one decision (approve, reject,
   or request more information) and resumes the graph to `completed_with_manual_review`.

**Persistence and idempotency.** Each graph node writes its result and the matching event to Postgres in one
transaction before returning. When a node runs again, for example after a resume, it reuses an existing valid result
instead of calling the agent again. The LangGraph checkpoint holds only statuses and IDs, and exists so a paused review
can resume from Postgres.

**Failures.** Failures are classified by typed error code, and each class is handled differently:

| Failure | Handling |
|---|---|
| Transient provider error (5xx, network) | Retry with exponential backoff and jitter |
| Rate limit (429) | Wait at least the provider's `Retry-After`, or give up if it asks for more than 30 s |
| Timeout | Abort the call, then retry if the policy allows |
| Malformed model output | One repair attempt that tells the model why its reply was rejected, then fail |
| Invalid input, internal error | No retry |

Analysis agents get 30 s per attempt and up to 3 attempts. The Recommendation Agent gets 60 s and 2 attempts. The whole
run has a 5-minute deadline, after which the execution ends `failed`. At most 2 model calls run at once in the
process. Every attempt is kept as its own record; a retry never overwrites a failed attempt.

**Live trace.** Every step appends to a per-execution event log with ordered sequence numbers.
`GET /api/executions/:id/stream` streams it over server-sent events (SSE) and replays from `Last-Event-ID`, so a
reconnecting or reloaded page loses nothing. Closing the browser does not stop a review.

### Starting a review safely

`POST /api/cases/:caseId/executions` accepts an optional `Idempotency-Key` header (1 to 200 characters). A unique
constraint on `(case_id, idempotency_key)` makes a repeated or concurrent request with the same key return the same
`executionId` (202 when created, 200 when it already existed) without starting a second workflow. Reusing a key with a
different autonomy mode returns 422. Without a key, every request starts a new review. The web app creates one key per
click of "Start review", so a double-click or a retry after an error starts one review.

### Restart recovery

Workflows run inside the API process. There is no job queue or worker, so **this is not production-grade crash
recovery**: if the API stops, every review it was running stops with it. On startup, before it accepts requests, the
API applies this policy ([ADR 0003](docs/adr/0003-interrupted-execution-recovery.md)):

- Executions left `initialising` or `running` become `interrupted`. Their unfinished agent attempts become `failed`
  with `INTERRUPTED_BY_RESTART`, and an `execution_interrupted` event is recorded. Nothing is deleted. To retry, start
  a new review; it takes a fresh snapshot of the case.
- Executions `waiting_for_review` are left alone. Their pause is saved in the checkpoint, so a decision submitted after
  the restart resumes them normally.
- If a review decision was recorded but the API stopped before resuming the workflow, the workflow is resumed from its
  checkpoint. Only the final steps run; no agent is called again.

A decision submitted in the moment between the execution showing `waiting_for_review` and its pause being saved gets
409 "The review pause is still being saved. Try again in a moment." and nothing is recorded.

## Assumptions

- All data is synthetic. Documents are represented by metadata and already-extracted fields; there is no file upload
  or OCR.
- All three analysis agents are mandatory. A review never continues with a partial set of results.
- A document is expired if its expiry date is before the date the review started; one expiring on that date is valid.
- The required documents are the identity document type declared on the case, plus a proof of address.
- Risk rules, thresholds, and policy rules are fixed in versioned code (`risk_rules.v1`, `policy.v1`). Changing them
  means a new version, and every execution records the versions it used.
- Facts that code can decide reliably (presence, dates, exact comparisons, configured rules) are checked by code. Only
  the consolidation into a recommendation uses a language model.
- The model is reached through an OpenAI-compatible chat-completions API.
- One API instance runs against the database at a time.
- "Automatic progression" means recording a synthetic outcome. It never triggers an action.
- There is no authentication; the reviewer ID is free text.

## Completed functionality

- **Cases:** list and search synthetic cases; create and edit a case and its documents with validation; view a case's
  past reviews. Editing a case never changes an existing review.
- **Reviews:** start a review in either autonomy mode, with safe double-clicks; three analysis agents in parallel; a
  model-backed recommendation grounded in cited findings; a deterministic, versioned policy gate with reason codes.
- **Human review:** pause, a reviewer decision recorded exactly once, and resume, including after a restart.
- **Resilience:** retries, timeouts, repair of malformed output, a workflow deadline, a model concurrency limit, and
  restart recovery.
- **Audit:** every agent attempt, finding, event, recommendation, policy evaluation, and human decision is persisted,
  with agent, prompt, schema, policy, and model versions.
- **Live UI:** a pipeline diagram that updates as each step runs (click a step for its attempts, findings, versions,
  and errors), a live event timeline with replay after reconnecting, and cards for the recommendation, policy result,
  findings, and the review form.
- **Metrics:** latency (excluding time waiting for a person), per-attempt duration, retries, and token usage when the
  provider reports it.
- **Demo:** ten seeded scenario cases and a script that runs them all.

## Demo scenarios

`npm run db:seed` creates ten synthetic cases, each labelled with its scenario in the UI. The outcomes below are for
*human review on exception* mode with the deterministic stub model. Each numbered row is asserted by
`apps/api/test/scenarios.test.ts`, and the extra row by `apps/api/test/policy.test.ts`.

| Case | Scenario | Status | Reason codes |
|---|---|---|---|
| SYN-0001 | 1. Clean case | `completed` (eligible for automatic progression) | none |
| SYN-0002 | 2. Missing mandatory document | `waiting_for_review` | `MANDATORY_DOCUMENT_MISSING`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0004 | 3. Identity mismatch (name, document number) | `waiting_for_review` | `HIGH_SEVERITY_IDENTITY_INCONSISTENCY`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0006 | 4. Address discrepancy that may be explainable | `waiting_for_review` | `RECOMMENDATION_NOT_APPROVE` |
| SYN-0005 | 5. High-risk indicators | `waiting_for_review` | `HIGH_RISK_INDICATOR`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0007 | 6. Ambiguous evidence | `waiting_for_review` | `INSUFFICIENT_EVIDENCE`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0008 | 7. Model provider timeout (demo fault) | `waiting_for_review`, no recommendation | `REQUIRED_AGENT_FAILED` |
| SYN-0009 | 8. Malformed model reply (demo fault) | `waiting_for_review`, no recommendation | `REQUIRED_AGENT_FAILED` |
| SYN-0010 | 9. Identity documents disagree | `waiting_for_review` | `HIGH_SEVERITY_IDENTITY_INCONSISTENCY`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0003 | Extra: several exceptions at once | `waiting_for_review` | five codes |

- **4:** the policy raises nothing for a possibly explainable address on its own; the case pauses only because the
  stub proposes `manual_review` for any finding.
- **6:** the date of birth is in another format and the industry only mentions a configured high-risk one, so the
  agents report uncertainty instead of guessing.
- **7 and 8:** these cases carry a synthetic `demo_fault` marker, set only by the seed (the API cannot set it). Only
  the stub model acts on it: it never answers (timeout) or replies with an invalid object. The marker never reaches a
  real model, so with a real model these cases review like clean ones. With no model configured, the Recommendation
  Agent timeout is 5 s instead of 60 s, so the timeout demo takes about 16 s.
- **9:** the passport and driving licence disagree on the date of birth, and the system does not pick a winner.

To run every demo case once against a running API and print a table of status, reason codes, latency, and retries:

```sh
npm run dev:api          # in one terminal
npm run scenarios        # in another; set API_URL if the API is not on 127.0.0.1:3001
```

## Automated tests

`npm test` runs 172 tests: 165 API tests in `apps/api/test` and 7 web tests for the pipeline diagram's state logic.
They never call a model (the test config removes the `LLM_*` variables and model replies are mocked). Tests that need a
database create a throwaway `test_<random>` schema, run the migrations into it, and drop only that schema afterwards.

The tests that carry the most weight prove the orchestration properties, not just the happy path:

| Property | Test (file: test name) |
|---|---|
| Agents really run in parallel | `executions.test.ts`: "runs the other agents while one is slow, instead of waiting for it serially" |
| A failed agent is never treated as a pass | `recommendation.test.ts`: "does not run the Recommendation Agent when a mandatory analysis agent failed" |
| The model cannot cite evidence that doesn't exist | `recommendation.test.ts`: "rejects a recommendation that cites a finding ID that was not accepted" |
| Findings must point at real data | `executions.test.ts`: "rejects findings whose evidence does not resolve to the snapshot" |
| Re-running a step doesn't repeat work | `executions.test.ts`: "reuses a persisted result instead of invoking the agent again when the graph re-runs" |
| Human review survives a restart | `review.test.ts`: "resumes a paused execution after a restart, from the Postgres checkpoint" |
| A decision is recorded exactly once | `review.test.ts`: "records only one decision when two reviews arrive at the same time" |
| Double-click starts one review | `executions.test.ts`: "creates one execution when two requests with the same key arrive at the same time" |
| Retries keep every attempt | `failure-handling.test.ts`: "retries a transient failure after a backoff, keeping the failed attempt as its own record" |
| The live trace has no gaps | `events.test.ts`: "are ordered and unique under concurrent writers, and a reader only ever sees a gap-free prefix" |
| Document text cannot act as instructions | `recommendation.test.ts`: "keeps document text inside the data block, where it cannot close the block or act as an instruction" |

Several of these were checked by deliberately breaking the code they guard (for example, making the graph run agents
one after another) and confirming the test failed.

## Known limitations

- **In-process execution:** a restart stops running reviews, which become `interrupted` and are not resumed
  automatically. There is no cancellation endpoint.
- **Single instance only:** a second API instance starting against the same database would mark the first
  instance's running reviews `interrupted`.
- **No authentication or authorisation:** anyone who can reach the API can create cases and record decisions, and the
  reviewer ID is free text.
- **Real model quality:** a model's answer can vary between runs. Under `recommendation.prompt.v2`,
  `nvidia/nemotron-3.5-lightning-30b-a3b` recommended `manual_review` for the clean case SYN-0001 because it read "no
  findings" as "no evidence". Prompt v3 states that an empty findings list means every check passed; with it, SYN-0001
  is recommended for `approve` and SYN-0002 (missing proof of address) still goes to `manual_review`. Only a few runs
  were checked, and there is no automated evaluation set. With its reasoning mode on, this model took 12–55 s per
  recommendation.
- **Conflicting findings:** the policy's `CONFLICTING_FINDINGS` code needs two agents to report different values for
  the same field. The three deterministic agents read different fields, so it cannot happen in a live run; it is
  covered by a test with mocked agents.
- **Live trace by polling:** each open stream reads the event log every 500 ms, adding up to 500 ms of delay and
  keeping Neon's compute awake while a review page is open.
- **Shared database branch:** development, tests, and demo data all use the same Neon branch (tests in throwaway
  schemas).
- **No browser end-to-end tests:** the UI is covered by type-checking, the pipeline unit tests, and manual checks.
- **No file upload or OCR**, and the sidebar does not collapse on small screens.

## Security considerations

- **Authentication:** none. The API listens on `127.0.0.1` only, which keeps it local during development, but it must
  not be exposed as is.
- **Input validation:** every API request body and parameter, and every agent and model output, is validated with Zod
  before use. Queries pass values as parameters; the only interpolated setting is the test schema name, which comes
  from the test setup, never from a request.
- **Prompt injection:** the Recommendation Agent sees only document types and accepted findings. Findings can quote
  values observed in documents, so that data sits inside a delimited block whose `<` and `>` characters are escaped so
  it cannot close the block, and the system prompt says to treat it as data only. The model has no tools and cannot take actions. Its output is
  schema-validated, every cited finding is checked, and the deterministic policy gate can only be made stricter by it.
- **Data minimisation:** each agent receives only the fields it needs, and tests assert the exact input each one gets.
  Only synthetic findings are sent to the model provider.
- **Secrets:** connection strings and the model API key live in `.env.local`, which Git ignores. They are not logged,
  and tests remove the model variables.
- **Audit trail:** events, agent attempts, and approval events are append-only records; a decision can be recorded
  only once per execution. Every execution records the agent, prompt, schema, policy, and model versions that produced
  it.
- **Demo faults:** the `demo_fault` marker can be set only by the seed, not through the API, and never reaches a real
  model.
- **Not yet done:** rate limiting, request size limits, security headers, and CORS configuration (development uses a
  same-origin proxy).

## How the solution would be productionised

1. **Identity and access:** single sign-on (OIDC), reviewer roles, verified reviewer identity on every decision, and
   separation of duties (for example, the person who created a case cannot approve it).
2. **Durable execution:** move workflows out of the API process into workers fed by a job queue, or a durable workflow
   engine, with leases and heartbeats so several instances can run safely and interrupted reviews can resume
   automatically. The orchestration code is already independent of the HTTP handlers.
3. **Environments:** separate Neon branches or databases for development, testing, staging, and production;
   migrations applied by the deployment pipeline; backups and point-in-time recovery.
4. **CI/CD:** type-check, tests against a throwaway Postgres, build, and deploy on every change. Serve the web app as
   static files from a CDN and put the API behind TLS.
5. **API hardening:** rate limits, request size limits, security headers, a CORS allow-list, and a cancellation
   endpoint.
6. **Observability:** OpenTelemetry traces and structured logs carrying execution and agent IDs; dashboards and alerts
   for failure rates, latency, retries, token use, and cost, with per-execution budgets.
7. **Model governance:** pin model versions; run a labelled evaluation set before any change of model or prompt; keep
   a fallback provider; and replace SSE polling with push notifications.
8. **Real data (if ever in scope):** encryption at rest, field-level access control, retention rules, a real document
   and OCR pipeline, and a formal compliance review. None of this exists today.

## Increasing autonomy safely over time

Today only a proposed `approve` with no policy exception can progress without a person, and even then it only records
a synthetic outcome. Autonomy could grow in measured steps, each reversible:

1. **Shadow mode.** Keep humans deciding every case, while recording what the system would have done. Measure how
   often it agrees with reviewers, per scenario and risk level.
2. **Evaluate before every change.** Because every execution stores the case snapshot and the versions it used, a new
   policy, prompt, or model can be replayed against historical cases and compared before it is switched on.
3. **Narrow automatic paths first.** Allow automatic progression only for the lowest-risk tier: every deterministic
   check clean, no risk indicators, and a recommendation that agrees with the rules. Widen the tier only when agreement
   stays high.
4. **Keep adverse decisions human.** Never automate rejections; they stay with a person.
5. **Audit samples.** Have reviewers check a random sample of automatically progressed cases, and watch override rates
   for drift.
6. **Kill switch.** The autonomy mode is per review, so switching to *human approval required* restores full human
   control immediately. Policy versions make any rollback explicit and traceable.
7. **Keep the gate deterministic.** The model may add caution but never remove an exception, whatever autonomy level
   is reached.

## Using a real OpenAI-compatible model

Set all three variables in `.env.local` (all or none; a partial set stops the API and names the missing variables):

```sh
LLM_BASE_URL=https://integrate.api.nvidia.com/v1   # any OpenAI-compatible base URL
LLM_API_KEY=...
LLM_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b
```

The Recommendation Agent then calls `POST {LLM_BASE_URL}/chat/completions` with `temperature: 0` and a JSON Schema
`response_format`, and the normal 60 s timeout applies. Only the Recommendation Agent uses the model, and only
synthetic findings are sent.

This has been tested against NVIDIA's hosted API with `nvidia/nemotron-3.5-lightning-30b-a3b`: replies are valid JSON,
with the model's reasoning returned separately, and token usage is recorded. With prompt v3, it recommended `approve`
for the clean case and `manual_review` for the missing-document case. `nvidia/nemotron-3.5-bolt-e4b` did not
answer within 90 seconds when tested, so its reviews timed out and went to a person with `REQUIRED_AGENT_FAILED`. Some
providers do not support `json_schema` response formats; the reply is validated either way.
