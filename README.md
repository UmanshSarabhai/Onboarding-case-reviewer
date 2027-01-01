# Multi-agent onboarding case reviewer

A prototype that reviews synthetic onboarding cases with several agents, a deterministic policy gate, and optional
human review.

**Synthetic data only. No real banking actions.** Every case, name, document, and identifier is made up. The system
records recommendations and synthetic outcomes; it never opens, refuses, or changes an account and never calls a
banking system. It is a decision-support prototype, **not a KYC/AML compliance system**, and makes no claim to meet any
regulatory standard.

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
   npm test             # creates a throwaway test_<random> schema on the linked branch and drops only that schema
   npm run typecheck
   ```

Tests never call a model: the test config removes the `LLM_*` variables, and model replies are stubbed or mocked.

## Architecture

```mermaid
flowchart LR
    UI[React + Vite web app] -->|REST + SSE| API[Fastify API]
    API --> CASES[Case module]
    API --> EXEC[Execution module]
    EXEC -->|in-process| GRAPH[LangGraph review workflow]
    GRAPH --> AGENTS[Document, Identity, Risk agents<br/>deterministic]
    GRAPH --> REC[Recommendation Agent<br/>OpenAI-compatible model or stub]
    GRAPH --> POLICY[Deterministic policy gate]
    CASES --> DB[(Neon Postgres:<br/>records, events, checkpoints)]
    EXEC --> DB
    GRAPH --> DB
```

An npm-workspaces monolith:

- `packages/contracts`: Zod schemas and types shared by the API and the web app (cases, agent results, findings,
  events, policy, review).
- `apps/api`: Fastify, `pg`, plain SQL migrations in `apps/api/migrations`, the LangGraph workflow in
  `src/modules/orchestration`, agents in `src/modules/agents`, the policy in `src/modules/policies`, and the model
  provider in `src/providers/llm`. Tests (Vitest) are in `apps/api/test`.
- `apps/web`: React + Vite. Case list and forms, the execution view with its live event timeline, and the review panel.

Agents never call each other or write workflow state. The graph (the supervisor) decides what runs, validates every
result, and persists it.

## Workflow stages

1. **Start.** `POST /api/cases/:caseId/executions` stores an immutable snapshot of the case, returns 202 with an
   `executionId`, and runs the workflow in the background inside the API process. Editing the case later never changes
   a running or finished review.
2. **Analysis, in parallel.** The Document Completeness, Identity Consistency, and Risk Indicator agents each receive a
   narrow input built from the snapshot. All three are deterministic code. Each result is validated against its Zod
   schema, and every evidence reference must point to a real field in the snapshot. Each attempt has a timeout (30 s)
   and up to 3 attempts with exponential backoff; invalid output gets one repair attempt. Every attempt is kept as its
   own record.
3. **Aggregate.** The graph waits for all three. All three are mandatory: if any failed after its retries, the
   Recommendation Agent is skipped, and the failure goes to the policy gate rather than counting as a pass.
4. **Recommend.** The Recommendation Agent sees only the document types and the accepted findings, wrapped as untrusted
   data in its prompt. It proposes `approve`, `reject`, or `manual_review` and must cite accepted finding IDs; a reply
   that is malformed or cites an unknown ID is rejected, repaired once, then treated as a failure. Timeout 60 s, 2
   attempts.
5. **Policy gate.** A pure, versioned rule set (`policy.v1`) turns structured facts into reason codes. It never reads a
   model's confidence or rationale, and only a proposed `approve` can progress without a person, so the model can make
   the gate stricter but never looser.
6. **Autonomy mode.** With no reason code (only possible in *human review on exception* mode with an `approve`
   proposal), the execution ends `completed` with the synthetic outcome `eligible_for_automatic_progression`. Otherwise
   it pauses as `waiting_for_review`. `POST /api/executions/:id/review` records one decision (approve, reject, or
   request more information) and resumes the graph to `completed_with_manual_review`. *Human approval required* mode
   always pauses.

Every step appends to a per-execution event log. `GET /api/executions/:id/stream` streams it over SSE and replays from
`Last-Event-ID`, so a reconnecting or reloaded page loses nothing. The whole run has a 5-minute deadline, after which
the execution ends `failed`. At most 2 model calls run at once in the process, and a 429 is retried no sooner than the
provider's `Retry-After` (or given up if it asks for more than 30 s).

## Key trade-offs

- **LangGraph.js rather than a hand-written state machine** ([ADR 0001](docs/adr/0001-langgraph-orchestration.md)):
  parallel branches, the join, and durable human-review interrupts come from the library. The cost is a second store to
  keep consistent, and graph topology changes can break resuming old paused executions.
- **Checkpoints for graph position, Postgres records for the audit trail**
  ([ADR 0002](docs/adr/0002-checkpoints-plus-postgres-records.md)): each node commits its result and event in one
  transaction and reuses an existing result when it runs again. Model calls are at-least-once: a crash between a reply
  and its commit can repeat a call.
- **In-process execution with no job queue** ([ADR 0003](docs/adr/0003-interrupted-execution-recovery.md)): simple to
  run, but a restart stops running reviews. See the next sections.
- **Deterministic analysis agents, one model-backed agent.** Facts such as a missing document or a date mismatch are
  checked by code; the model only consolidates findings into a recommendation. This keeps most outcomes reproducible.
- **Every policy exception goes to a person**, including a failed agent, instead of ending `blocked`.
- **SSE by polling the event log every 500 ms** rather than an in-process notifier: nothing can be missed, and it works
  across a restart, at the cost of up to 500 ms latency and one small query per open stream.

## Starting a review safely

`POST /api/cases/:caseId/executions` accepts an optional `Idempotency-Key` header (1 to 200 characters). A unique
constraint on `(case_id, idempotency_key)` makes a repeated or concurrent request with the same key return the same
`executionId` (202 when created, 200 when it already existed) without starting a second workflow. Reusing a key with a
different autonomy mode returns 422. Without a key, every request starts a new review. The web app creates one key per
click of "Start review", so a double-click or a retry after an error starts one review.

## In-process execution and restart recovery

Workflows run inside the API process. There is no job queue or worker, so **this is not production-grade crash
recovery**: if the API stops, every review it was running stops with it. Postgres keeps the records and the LangGraph
checkpoints, but nothing resumes an interrupted run automatically.

On startup, before it accepts requests, the API applies this policy (`docs/adr/0003`):

- Executions left `initialising` or `running` become `interrupted`. Their unfinished agent attempts become `failed`
  with `INTERRUPTED_BY_RESTART`, and an `execution_interrupted` event is recorded. Nothing is deleted, and the history
  stays visible. To retry, start a new review; it takes a fresh snapshot of the case.
- Executions `waiting_for_review` are left alone. Their pause is saved in the checkpoint, so a decision submitted
  after the restart resumes them normally.
- If a review decision was recorded but the API stopped before resuming the workflow, the workflow is resumed from its
  checkpoint. Only the final steps run; no agent is called again.

A decision submitted in the moment between the execution showing `waiting_for_review` and its pause being saved gets
409 "The review pause is still being saved. Try again in a moment." and nothing is recorded.

**One API instance only.** Recovery assumes any `running` execution belongs to a process that no longer exists. A
second API instance starting against the same database would mark the first instance's running reviews `interrupted`.

## Demo scenarios

`npm run db:seed` creates ten synthetic cases. Each is labelled with its scenario in the case list and on the case
page. Outcomes below are for *human review on exception* mode with the deterministic stub model. Each numbered row is
asserted by `apps/api/test/scenarios.test.ts`, and the extra one by `apps/api/test/policy.test.ts`.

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
| SYN-0010 | 9. Conflicting results: identity documents disagree | `waiting_for_review` | `HIGH_SEVERITY_IDENTITY_INCONSISTENCY`, `RECOMMENDATION_NOT_APPROVE` |
| SYN-0003 | Extra: several exceptions at once | `waiting_for_review` | five codes |

Notes on the less obvious rows:

- **4:** the policy raises nothing for a possibly explainable address on its own; the case pauses only because the
  stub proposes `manual_review` for any finding. A real model that proposed `approve` would let it complete.
- **6:** the date of birth is in another format and the industry only mentions a configured high-risk one, so the
  agents report `IDENTITY_VALUE_AMBIGUOUS` and `RISK_RULE_INCONCLUSIVE` instead of guessing.
- **9:** the passport agrees with the application's date of birth and the driving licence does not; the system does not
  pick a winner. The policy's `CONFLICTING_FINDINGS` code (two *agents* reporting different values for the same field)
  cannot come from the three deterministic agents, because each reads different fields. It is covered with mocked
  agents in `apps/api/test/policy.test.ts`.
- **7 and 8, demo faults:** these cases carry a synthetic `demo_fault` marker, set only by the seed (the API cannot set
  it) and shown on the case page. Only the stub model acts on it: for `provider_timeout` it never answers, so both
  Recommendation Agent attempts time out; for `malformed_output` it replies with an invalid object, so both the attempt
  and its repair are rejected as `INVALID_OUTPUT`. The marker is passed to the provider beside the prompt, never in
  it, and the OpenAI-compatible provider does not send it, so with a real model these cases review like clean cases.
  When no model is configured, the server gives the Recommendation Agent a 5 s timeout instead of 60 s (the stub answers
  instantly), so the timeout demo takes about 16 s rather than over two minutes.

### Running them

In the UI, open a case, choose the autonomy mode, and start a review; the execution page shows the live trace, findings,
recommendation, policy reason codes, and the review form. To run every demo case once against a running API (one at a
time, review on exception) and print a results table:

```sh
npm run dev:api          # in one terminal
npm run scenarios        # in another; set API_URL if the API is not on 127.0.0.1:3001
```

Reviews left `waiting_for_review` can be decided in the UI or with
`POST /api/executions/:id/review` (`{"action": "approve" | "reject" | "request_more_information", "reviewerId": "..."}`).

### Metrics

Each execution records, and the execution page shows:

- **Latency:** from the start request until the run paused for review or ended. Time waiting for a person is excluded.
- **Per-agent latency:** the duration of every attempt.
- **Retries:** agent attempts after the first, across all agents.
- **Token usage:** per attempt and summed per execution, when the provider reports `usage`. It is empty for the
  deterministic agents and the stub.

## Using a real OpenAI-compatible model

Set all three variables in `.env.local` (all or none; a partial set stops the API with the missing names):

```sh
LLM_BASE_URL=https://your-provider.example/v1   # the provider's OpenAI-compatible base URL
LLM_API_KEY=...
LLM_MODEL=...
```

The Recommendation Agent then calls `POST {LLM_BASE_URL}/chat/completions` with `temperature: 0` and a JSON Schema
`response_format`, and the normal 60 s timeout applies. Only the Recommendation Agent uses the model; only synthetic
findings are sent. **This path has been tested against a local mock server only, never against a real provider.** Some
compatible APIs do not support `json_schema` response formats; the reply is validated either way.

## Not built

No authentication (the reviewer ID is free text), no file upload or OCR (documents are synthetic metadata and
extracted fields), no cancellation endpoint, no multi-instance coordination, and no automatic resume of interrupted
reviews.
