# Multi-Agent Onboarding Case Reviewer
## Requirements, Proposed Architecture, Orchestration Design, and Engineering Risks

**Document purpose:** Provide a second engineering/architecture agent with a complete brief to review before implementation begins.

**Project status:** Design proposal. No implementation decisions should be treated as final until the architecture review is complete.

---

## 1. Project objective

Build a full-stack application that reviews a **synthetic banking onboarding case** using multiple specialised AI agents. The agents must perform distinct tasks, return validated structured findings, and contribute to a consolidated recommendation.

The project must demonstrate genuine task decomposition, controlled collaboration, workflow-state management, explainability, resilience, and a credible path towards progressively autonomous processing.

The system is a decision-support prototype. It must not use real customer or banking data, and it must not execute real banking actions.

### Core outcomes

1. A user can create, upload, or select a synthetic onboarding case.
2. A supervisor coordinates specialised agents with explicit responsibilities.
3. Agent inputs and outputs follow typed contracts and are validated at runtime.
4. Independent analysis tasks can run concurrently.
5. Dependent tasks run only after their prerequisites have completed.
6. The workflow produces an explainable recommendation:
   - `approve`
   - `reject`
   - `manual_review`
7. The UI exposes agent findings, workflow events, errors, retries, and the final outcome.
8. Two autonomy modes are supported:
   - Human approval required.
   - Human review only on exception.
9. Agent failure, malformed output, conflicting findings, and incomplete execution are handled safely.

---

## 2. Functional requirements

### 2.1 Case management

The user must be able to:

- Create a synthetic case manually.
- Upload synthetic supporting documents or document metadata.
- Select from predefined synthetic cases.
- View and edit case information before starting a review.
- Start a review using a selected autonomy mode.
- View previous executions and their outcomes.

A case should contain, at minimum:

- Customer profile.
- Identity details.
- Address details.
- Employment or company information.
- Supporting document information.
- Basic risk indicators.

Document handling can initially use synthetic metadata and extracted text. Full OCR or document-understanding infrastructure is not necessary for the first version unless it is specifically required by the reviewer.

### 2.2 Specialised agents

At least three agents are required. The proposed design uses four:

| Agent | Responsibility | Must not do |
|---|---|---|
| Document Completeness Agent | Check required document presence, expiry, readability, and completeness | Make the overall onboarding decision |
| Identity Consistency Agent | Compare identity attributes across the application and supporting evidence | Treat every mismatch as proof of fraud |
| Risk Indicator Agent | Evaluate predefined risk indicators and explain relevant evidence | Invent risk policies or thresholds |
| Recommendation Agent | Consolidate upstream findings and propose an outcome with reasons | Execute an approval or rejection action |

Each agent must have:

- A clearly defined goal.
- A versioned input contract.
- A versioned output contract.
- Explicit permitted data access.
- Defined failure states.
- A timeout and retry policy.
- A clear completion condition.
- Evidence references for its findings.

### 2.3 Workflow and outcomes

The system must:

- Coordinate agents through a supervisor/orchestrator.
- Execute independent agents concurrently where safe.
- Enforce dependencies between workflow stages.
- Validate every agent output before accepting it.
- Handle partial failure and conflicting results.
- Produce a final recommendation and explanation.
- Persist the execution history.
- Support the two autonomy modes described above.

### 2.4 Visibility and auditability

The UI should show:

- Overall workflow status.
- Agent status and execution duration.
- Agent findings and evidence.
- Agent errors and retry attempts.
- Supervisor routing decisions.
- Recommendation and policy evaluation.
- Human review/approval events.
- A chronological execution trace.

---

## 3. Proposed technology stack

| Layer | Proposed technology | Notes |
|---|---|---|
| Frontend | React + TypeScript + Vite | Case creation and review dashboard |
| Agent execution visualisation | React Flow or a custom trace/timeline UI | React Flow is optional; a timeline may be enough |
| API/backend | Node.js + TypeScript | No NestJS |
| HTTP layer | Node.js HTTP server or a lightweight framework such as Express/Fastify | Keep the backend modular without adopting a large application framework |
| Orchestration | LangGraph.js | Proposed choice for stateful graph execution, parallel branches, conditional routing, and human interrupts |
| Runtime validation | Zod | Validate untrusted LLM output and API input |
| Database | PostgreSQL hosted on Neon | Relational records plus JSONB for structured snapshots; also stores LangGraph checkpoints |
| ORM | Prisma | Optional; SQL migrations and a query layer are also acceptable |
| LLM | Free-tier model (to be chosen) | Configured through environment variables; provider isolated behind an interface |
| Streaming | Server-Sent Events (SSE) | Stream persisted workflow events to the frontend |
| Testing | Vitest or Jest | Unit, integration, and workflow tests |
| Observability | Structured logs; OpenTelemetry if time permits | Include execution and agent correlation IDs |
| Local environment | Node.js with a `.env` file | The database is hosted on Neon, so no local PostgreSQL or Docker is needed |

### Database and model configuration

Copy `.env.example` to `.env`, fill it in, and keep `.env` out of Git.

| Variable | Use |
|---|---|
| `DATABASE_URL` | Neon pooled connection (host contains `-pooler`) for application queries and checkpoints |
| `DATABASE_URL_DIRECT` | Neon direct connection for migrations and checkpointer setup |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Model provider; the adapter assumes an OpenAI-compatible API |

- Run the checkpointer's `setup()` once, as part of migrations.
- Neon's free compute sleeps when idle. Set a connection timeout that tolerates a cold start and handle dropped idle connections.
- Free model tiers usually have tight rate limits. Limit concurrency and back off on HTTP 429.
- Send only synthetic data to the model.

### Explicit scope decisions

- **No NestJS.** Use Node.js + TypeScript with a small HTTP layer and clear modules.
- **No background-job system in the initial implementation.** Do not add BullMQ or Redis at this stage.
- Run the workflow in the backend process and stream its events to the frontend.
- Keep the orchestration code independent of HTTP handlers so that it can later be moved to dedicated workers if required.
- Do not introduce microservices for this assignment. Start with a modular monolith.

### Important consequence of not using a job queue

Without a background worker or durable external workflow runtime, a long-running workflow is tied to the lifetime and availability of the backend process. Database persistence and graph checkpoints can help recovery, but they do not by themselves guarantee that an interrupted in-process execution will automatically resume.

The implementation must document this limitation and avoid claiming production-grade crash recovery. If the process restarts, the system should identify executions left in a running state and mark them as interrupted or recoverable according to a deliberately implemented recovery policy.

---

## 4. Proposed high-level architecture

```mermaid
flowchart TD
    UI[React + TypeScript UI]
    API[Node.js API]
    CASE[Case Management Module]
    EXEC[Execution Management Module]
    ORCH[LangGraph Supervisor / Orchestrator]
    STATE[Typed Workflow State]
    DOC[Document Agent]
    ID[Identity Agent]
    RISK[Risk Indicator Agent]
    REC[Recommendation Agent]
    POLICY[Deterministic Policy Gate]
    HUMAN[Human Review / Approval]
    DB[(Neon PostgreSQL)]
    SSE[SSE Event Stream]

    UI -->|REST: create case / start execution| API
    API --> CASE
    API --> EXEC
    CASE <--> DB
    EXEC --> ORCH
    ORCH <--> STATE
    STATE --> DOC
    STATE --> ID
    STATE --> RISK
    DOC --> ORCH
    ID --> ORCH
    RISK --> ORCH
    ORCH --> REC
    REC --> ORCH
    ORCH --> POLICY
    POLICY -->|Approval required / exception| HUMAN
    POLICY -->|Eligible for automatic progression| ORCH
    HUMAN --> ORCH
    ORCH --> DB
    ORCH --> SSE
    SSE --> UI
```

### Separation of responsibilities

- **React UI:** Collects case data, starts executions, displays events and findings, and submits human decisions.
- **Node.js API:** Handles authentication if included, request validation, case management, execution creation, and approval endpoints.
- **Orchestration module:** Owns workflow transitions, agent invocation, dependency management, retries, timeouts, and termination.
- **Agent modules:** Perform bounded analysis and return structured outputs. They do not own workflow routing.
- **Policy module:** Applies deterministic rules to decide whether a recommendation requires human review.
- **Persistence module:** Stores cases, agent runs, findings, events, decisions, and approval records.

Agents should not independently write arbitrary workflow state or call one another directly. The supervisor owns hand-offs and state transitions.

---

# 5. Critical design section: Agent coordination and orchestration

This is the most important part of the project. The orchestration layer must demonstrate more than invoking several LLM functions.

## 5.1 Coordination model

Use a **supervisor-controlled, shared-state workflow**.

The supervisor owns the graph and controls:

- Which agent is eligible to run.
- What input each agent receives.
- Whether agents can run in parallel.
- When an agent result is accepted.
- Whether an agent should be retried.
- Whether the workflow can continue with a partial result.
- When the recommendation agent can run.
- When human review is required.
- When the workflow is complete or failed.

Agents do not send arbitrary conversational messages to one another. They return typed results to the orchestrator. The orchestrator validates and stores those results in the workflow state.

This is a better fit than unconstrained agent-to-agent chat because the task is a bounded review process with explicit dependencies and audit requirements.

## 5.2 Proposed workflow stages

### Stage 0: Create and validate the case

1. User creates or selects a synthetic case.
2. API validates the case payload.
3. API creates a workflow execution with a unique `executionId`.
4. Orchestrator loads a versioned case snapshot.
5. Workflow state is initialised.

The execution must use an immutable snapshot of the case data. If the case is edited later, the existing execution should continue to refer to the original snapshot.

### Stage 1: Prepare agent-specific inputs

Build a separate context for each agent. Do not pass the entire case and every document to every agent by default.

Examples:

- Document Agent: required document list, document metadata, extracted document fields.
- Identity Agent: relevant identity fields from the application and supporting documents.
- Risk Agent: predefined risk indicators and relevant employment/company attributes.

Input builders should be deterministic, testable functions. They should also enforce data minimisation.

### Stage 2: Run independent agents in parallel

The Document, Identity, and Risk agents can initially run in parallel because they analyse different aspects of the same validated case.

The supervisor should:

1. Mark each agent run as `queued` or `pending`.
2. Mark it `running` immediately before invocation.
3. Invoke eligible agents concurrently, subject to a configurable concurrency limit.
4. Apply an individual timeout to each agent.
5. Validate each result against its output schema.
6. Persist the result and corresponding event.
7. Mark the run as `completed`, `failed`, or another explicit terminal state.

Do not let one failed agent silently become an empty successful result.

### Stage 3: Aggregate and assess agent results

After the parallel stage settles, the supervisor evaluates the result set.

Questions the supervisor must answer:

- Did every required agent reach a terminal state?
- Which agents completed successfully?
- Which agents failed after retries?
- Are any required outputs missing?
- Are there conflicting findings?
- Is there sufficient evidence to proceed?
- Does policy require human review before recommendation?

A failed agent should not automatically be interpreted as a clean result.

For the first version, the safest default is: if a mandatory agent has no valid result after its retry policy is exhausted, do not produce an ordinary approve/reject recommendation. Escalate the case to manual review or mark the execution as blocked, with the reason recorded.

### Stage 4: Run the Recommendation Agent

The Recommendation Agent runs only when the supervisor determines that the required upstream results are available and valid.

It receives:

- The immutable case snapshot or a minimal relevant summary.
- Validated outputs from the Document Agent.
- Validated outputs from the Identity Agent.
- Validated outputs from the Risk Agent.
- Any explicit uncertainty or failure information the workflow permits it to consider.

It returns a proposed outcome, rationale, unresolved issues, and references to supporting findings.

The recommendation must not introduce unsupported facts. The supervisor should verify that every referenced finding ID exists in the accepted upstream findings.

### Stage 5: Apply the deterministic policy gate

The policy gate is separate from the Recommendation Agent.

It evaluates structured facts and configured policy rules, for example:

- Mandatory document missing.
- High-severity identity inconsistency.
- High-risk indicator.
- Required agent failed.
- Conflicting findings.
- Recommendation references an unknown finding.
- Confidence or evidence requirements not met.

The policy gate determines whether human review is required. It should not rely solely on an LLM-generated confidence value.

The policy should be versioned, testable, and explainable through reason codes.

### Stage 6: Apply the selected autonomy mode

**Mode A: Human approval required**

1. The recommendation is generated.
2. The policy evaluation and findings are displayed.
3. The workflow pauses at a human-review/approval state.
4. A reviewer submits approve, reject, or request-more-information.
5. The human action is persisted as an approval event.
6. The workflow reaches its appropriate terminal state.

**Mode B: Human review only on exception**

1. The recommendation is generated.
2. The deterministic policy gate evaluates the result.
3. If no exception exists, the system records the recommendation as eligible for automatic progression.
4. If an exception exists, the workflow pauses for human review.
5. The review outcome is persisted.

For this prototype, automatic progression means recording a synthetic workflow outcome. It must not trigger a real banking action.

### Stage 7: Terminate and summarise

The workflow must reach an explicit terminal state, such as:

- `completed`
- `completed_with_manual_review`
- `failed`
- `blocked`
- `cancelled`

Persist the final recommendation, policy result, execution summary, and all relevant events.

---

## 5.3 Workflow state design

The state must be explicit and typed. Avoid an unstructured object that agents can mutate freely.

A conceptual TypeScript design:

```typescript
type WorkflowStatus =
  | "initialising"
  | "running"
  | "waiting_for_review"
  | "completed"
  | "completed_with_manual_review"
  | "failed"
  | "blocked"
  | "cancelled";

type AgentStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "timed_out"
  | "skipped";

type AutonomyMode =
  | "human_approval_required"
  | "human_review_on_exception";

interface WorkflowState {
  executionId: string;
  caseId: string;
  caseSnapshotVersion: number;
  autonomyMode: AutonomyMode;
  status: WorkflowStatus;

  agentRuns: {
    document: AgentRunState;
    identity: AgentRunState;
    risk: AgentRunState;
    recommendation: AgentRunState;
  };

  acceptedFindings: Finding[];
  policyEvaluation?: PolicyEvaluation;
  recommendation?: RecommendationOutput;

  retryCounts: Record<string, number>;
  errors: WorkflowError[];

  currentStage: string;
  createdAt: string;
  updatedAt: string;
}

interface AgentRunState {
  status: AgentStatus;
  attempt: number;
  startedAt?: string;
  completedAt?: string;
  output?: unknown;
  error?: WorkflowError;
}
```

This is illustrative, not a final schema. The reviewer should assess whether the state is too large, whether agent outputs should be stored separately and referenced by ID, and how LangGraph state reducers should merge parallel updates safely.

**Important state-management rule:** Parallel agents should write to separate, well-defined state keys or return independent results for the supervisor to aggregate. Avoid concurrent replacement of one shared object.

Use Zod schemas at every external boundary, including API input and LLM output. TypeScript types alone do not validate runtime data.

## 5.4 Typed agent contracts

Define common contracts, while retaining agent-specific output schemas.

```typescript
type FindingSeverity = "low" | "medium" | "high";

interface EvidenceReference {
  sourceId: string;
  field: string;
  observedValue?: string;
}

interface Finding {
  id: string;
  agentId: string;
  code: string;
  description: string;
  severity: FindingSeverity;
  evidenceReferences: EvidenceReference[];
}

interface AgentError {
  code: string;
  message: string;
  retryable: boolean;
}

interface AgentResult<TOutput> {
  agentId: string;
  executionId: string;
  status: "completed" | "failed";
  output?: TOutput;
  error?: AgentError;
  durationMs: number;
  model?: string;
  promptVersion: string;
  schemaVersion: string;
}
```

The generic `AgentResult<TOutput>` gives the orchestrator a consistent envelope, while each agent retains a distinct payload schema.

Do not make every agent return an identical generic findings object if that removes meaningful domain-specific structure. Use shared fields where appropriate and specific fields for each agent.

## 5.5 Agent invocation interface

Keep the orchestration layer independent of the LLM provider.

```typescript
interface Agent<Input, Output> {
  readonly id: string;
  readonly version: string;

  run(
    input: Input,
    context: AgentExecutionContext
  ): Promise<AgentResult<Output>>;
}

interface AgentExecutionContext {
  executionId: string;
  caseId: string;
  attempt: number;
  signal: AbortSignal;
}
```

The `AbortSignal` allows a timeout or cancellation to be propagated to supported provider calls. Confirm that the chosen SDK actually honours cancellation.

The orchestrator should not need to know whether an agent uses OpenAI, Anthropic, deterministic code, or a mocked implementation.

## 5.6 Agent design: LLM versus deterministic logic

Not every check should use an LLM.

Use deterministic code for facts that can be evaluated reliably:

- Required document type is present.
- Document expiry date is before a reference date.
- Mandatory fields are empty.
- Two normalised values are exactly equal.
- A configured risk rule has been triggered.

Use an LLM where interpretation is genuinely useful:

- Explain an ambiguous mismatch.
- Interpret synthetic unstructured employment descriptions.
- Summarise evidence from several findings.
- Produce a readable rationale grounded in accepted findings.

The architecture should make it clear which output is a deterministic fact and which is an AI interpretation.

## 5.7 Parallel execution and aggregation

The first three agents are independent and can be invoked concurrently. However, the supervisor must explicitly aggregate their outcomes.

Questions for implementation and review:

- Does the orchestration framework support parallel graph branches and a well-defined join?
- How are partial branch failures represented?
- Does the graph wait for every branch, or can it continue when a configured quorum is met?
- Is a quorum even appropriate for this workflow? For mandatory checks, probably not.
- How are concurrent state updates merged?
- Can an agent be accidentally invoked twice after a graph resume?
- What is the idempotency boundary: agent run, attempt, or entire execution?
- How are results persisted before the next graph node runs?

Recommended initial rule: all three mandatory analysis agents must produce valid results before the Recommendation Agent runs. If any mandatory agent exhausts its retry policy, route to manual review or a blocked state instead of treating missing output as a pass.

## 5.8 Retries, timeouts, and failure handling

Define failure classes rather than treating every error the same way.

| Failure class | Example | Expected handling |
|---|---|---|
| Transient provider failure | HTTP 5xx, temporary network error | Bounded retry with backoff |
| Rate limit | Provider returns 429 | Respect retry guidance and apply backoff |
| Timeout | Agent exceeds its time budget | Abort where supported; retry only if policy permits |
| Invalid structured output | Output fails Zod validation | One bounded repair/retry, then fail |
| Invalid input | Required case data is absent | Do not retry; mark input/business exception |
| Business finding | Missing document or mismatch | Successful agent result containing a finding |
| Internal error | Unexpected application exception | Record error, fail safely, alert/log |

Suggested initial settings for a prototype:

- Per-agent timeout: configurable, initially around 30–60 seconds depending on model and prompt.
- Maximum attempts: 2 or 3, including the first attempt.
- Exponential backoff with jitter for transient errors.
- No automatic retries for invalid input or deterministic business findings.
- A total workflow deadline to prevent unbounded execution.

These are starting values to test, not universal production settings.

A retry must create a traceable attempt record. Preserve the failed attempt rather than overwriting it with the successful attempt.

## 5.9 Idempotency and duplicate execution

Potential causes:

- User double-clicks Start.
- Frontend retries after a network timeout.
- Browser reconnects.
- Backend receives duplicate requests.
- Graph resume accidentally repeats a completed node.

Design questions:

- Does `POST /executions` accept an idempotency key?
- Is there a unique constraint on `(caseId, idempotencyKey)` or an equivalent request identity?
- Is an agent run uniquely identified by `(executionId, agentId, attempt)`?
- Before invoking an agent after a resume, can the orchestrator determine whether a valid result already exists?
- Are event writes and state transitions transactionally consistent?

Do not assume an LLM request is exactly-once. Aim for idempotent workflow behaviour and explicitly tolerate at-least-once invocation where necessary.

## 5.10 Human-in-the-loop pause and resume

This needs deliberate design.

When a workflow reaches human review:

1. Persist the recommendation and policy evaluation.
2. Set execution status to `waiting_for_review`.
3. Persist a checkpoint or enough state to resume.
4. Return control to the API/UI.
5. Accept a reviewer action through a separate endpoint.
6. Validate that the execution is actually waiting for review.
7. Validate reviewer permissions if authentication is included.
8. Persist the approval event.
9. Resume the workflow from the correct checkpoint.
10. Ensure the same approval event cannot be applied twice.

Review whether the chosen LangGraph.js persistence/checkpoint mechanism supports the required resume behaviour in the deployment model. Do not assume an in-memory checkpointer provides durable pause/resume across process restarts.

## 5.11 Workflow events and SSE

Use a persisted event log as the source of truth for the UI.

Example event types:

```typescript
type WorkflowEventType =
  | "execution_started"
  | "agent_queued"
  | "agent_started"
  | "agent_completed"
  | "agent_failed"
  | "agent_retry_started"
  | "findings_aggregated"
  | "recommendation_started"
  | "recommendation_completed"
  | "policy_evaluated"
  | "human_review_required"
  | "human_decision_recorded"
  | "execution_completed"
  | "execution_failed";

interface WorkflowEvent {
  id: string;
  executionId: string;
  sequenceNumber: number;
  type: WorkflowEventType;
  timestamp: string;
  agentId?: string;
  payload: Record<string, unknown>;
}
```

SSE should deliver these events to the browser. It should not be the only place where events exist.

Consider:

- How the client reconnects after losing the connection.
- How it requests events after its last received sequence number.
- How duplicate events are ignored.
- How event ordering is preserved.
- Whether heartbeats are required.
- How the API handles a client disconnect without cancelling the workflow.
- Whether proxy/server timeouts affect long-lived SSE connections.

The browser connection and workflow execution must have separate lifecycles. Closing the browser tab should not automatically cancel an execution.

---

# 6. Decision governance and autonomy

## 6.1 Separate recommendation from decision policy

The Recommendation Agent proposes one of:

- `approve`
- `reject`
- `manual_review`

A deterministic policy gate independently evaluates whether the recommendation can progress under the selected autonomy mode.

The policy gate should return:

```typescript
interface PolicyEvaluation {
  requiresHumanReview: boolean;
  reasonCodes: string[];
  policyVersion: string;
  evaluatedAt: string;
}
```

Potential policy exceptions:

- Mandatory agent failed.
- Required document missing.
- High-severity identity mismatch.
- High-risk indicator.
- Conflicting findings.
- Unsupported or missing evidence.
- Recommendation references findings that do not exist.
- Required information is uncertain or incomplete.

A low model confidence score may be a signal for review, but should not be the sole policy criterion.

## 6.2 Do not conflate recommendation and action

The prototype records a recommendation or synthetic review outcome. It does not call a banking system, create a real account, or execute a real approval/rejection.

This boundary should be visible in the architecture, API naming, UI wording, and documentation.

## 6.3 Policy versioning

Persist the policy version used for each execution. If the policy changes later, historical cases must retain the version that produced their recorded outcome.

Also record:

- Agent version.
- Prompt version.
- Output schema version.
- Model/provider identifier.
- Case snapshot version.
- Execution configuration.

This is necessary to explain why two executions of the same case may produce different results.

---

# 7. Data model proposal

Use relational tables for entities and lifecycle records. JSONB is appropriate for versioned input/output snapshots, but should not replace all relational structure.

| Table | Main purpose | Example fields |
|---|---|---|
| `cases` | Synthetic onboarding case | id, profile, identity, address, employment, status, created_at |
| `documents` | Supporting document metadata | id, case_id, document_type, file_reference, metadata, extraction_status |
| `workflow_executions` | One review run | id, case_id, case_snapshot, autonomy_mode, status, current_stage, started_at, completed_at |
| `agent_runs` | One agent attempt | id, execution_id, agent_id, attempt, status, input_snapshot, output, error, duration_ms |
| `findings` | Normalised findings | id, execution_id, agent_run_id, code, severity, description, evidence_references |
| `workflow_events` | Append-only execution history | id, execution_id, sequence_number, event_type, payload, created_at |
| `decisions` | Recommendation and policy result | id, execution_id, recommendation, rationale, policy_result, policy_version |
| `approval_events` | Human review actions | id, execution_id, reviewer_id, action, comments, created_at |

### Data-model review questions

- Should agent output JSON be stored in `agent_runs`, with important findings normalised into `findings`?
- How will immutable case snapshots be represented?
- How will event sequence numbers be generated safely under concurrent writes?
- What unique constraints prevent duplicate attempts and approval actions?
- Which records are append-only?
- How will schema versions be stored and migrated?
- How will uploaded synthetic files be stored and referenced?
- Are sensitive fields excluded from logs and traces?

For this prototype, use synthetic data only. Do not include real identity numbers, real addresses, or real banking documents.

---

# 8. API proposal

A small REST API is sufficient.

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/cases` | Create a synthetic case |
| `GET` | `/api/cases` | List available cases |
| `GET` | `/api/cases/:caseId` | Get case details |
| `PATCH` | `/api/cases/:caseId` | Update a case before execution |
| `POST` | `/api/cases/:caseId/executions` | Start a review |
| `GET` | `/api/executions/:executionId` | Get execution status and summary |
| `GET` | `/api/executions/:executionId/events` | Retrieve persisted events |
| `GET` | `/api/executions/:executionId/stream` | Subscribe to SSE events |
| `GET` | `/api/executions/:executionId/findings` | Get accepted findings |
| `POST` | `/api/executions/:executionId/review` | Submit a human review decision |

The `POST /executions` response should return promptly with an `executionId`. The backend can then run the workflow asynchronously within the same Node.js process and stream progress through SSE. This is in-process asynchronous execution, not a separate background-job system.

The reviewer should assess the implications of this approach for process restarts, concurrency, memory pressure, and request cancellation.

---

# 9. Bottlenecks and risks

| Risk / bottleneck | Why it occurs | Proposed mitigation |
|---|---|---|
| LLM latency | Several model calls are required | Parallelise independent agents; use smaller models for bounded tasks |
| Provider rate limits | Concurrent agent calls can exceed quotas | Global and per-provider concurrency limits; bounded backoff |
| Token cost | Excessive case context is passed to every agent | Agent-specific context builders and input-size limits |
| Invalid structured output | Model output may violate the expected schema | Structured output where available plus Zod validation |
| Hallucinated findings | Model asserts details not supported by the case | Evidence references, constrained prompts, validation against source data |
| Agent overlap | Two agents make the same assessment | Narrow responsibilities and explicit ownership of each finding type |
| Conflicting findings | Agents interpret ambiguous evidence differently | Preserve both findings and route conflict to policy/human review |
| Partial workflow failure | One mandatory agent fails | Explicit failure state; never interpret missing output as a pass |
| Duplicate invocation | Retries, reconnects, or graph resume | Idempotency keys, attempt IDs, persisted result checks |
| Concurrent state updates | Parallel agents update shared state | Separate state keys and controlled aggregation |
| Long-running execution | LLM calls may take tens of seconds | Return execution ID promptly; use SSE; set timeouts and total deadline |
| Node process restart | In-process workflow is interrupted | Persist state/events; detect interrupted executions; document recovery limits |
| SSE disconnect | Browser or network disconnects | Persist events and support reconnect from sequence number |
| Database contention | Concurrent execution writes | Transactions, indexes, connection pooling, short write transactions |
| Unbounded cost | Retries or large prompts increase token use | Per-execution token/cost budgets and maximum attempts |
| Prompt injection in documents | Document content may contain hostile instructions | Treat extracted content as untrusted data; never let it override system instructions or grant tools |
| Unsafe autonomy | AI output is treated as an executable decision | Deterministic policy gate and explicit human-review controls |
| Poor auditability | Only final state is stored | Append-only events and per-attempt records |
| Evaluation gaps | Happy-path demos hide weaknesses | Synthetic edge-case suite and repeatable evaluation |

---

# 10. Orchestration-layer design questions for the reviewer

The reviewer should focus especially on the following questions before implementation.

## A. Framework fit and graph design

1. Is LangGraph.js the right framework for this bounded workflow, or would a small custom TypeScript state machine be simpler and sufficiently robust?
2. Which LangGraph.js features are actually needed: graph state, parallel branches, conditional edges, checkpointers, interrupts, or subgraphs?
3. What is the smallest graph that clearly expresses the workflow?
4. Should each agent be a graph node, or should the three independent agents be represented as parallel nodes?
5. How does the graph join parallel branches?
6. How should graph state reducers merge parallel updates?
7. Which graph state belongs in the checkpoint, and which larger outputs should be stored in PostgreSQL and referenced by ID?
8. How will the graph be versioned when its topology or state schema changes?

## B. Execution semantics

1. What happens if the Node.js process exits during an agent call?
2. What happens if it exits after an agent result is generated but before that result is persisted?
3. Can a resumed graph repeat an LLM call?
4. How do we prevent duplicate agent invocations or duplicate event writes?
5. Is execution at-most-once, at-least-once, or effectively-once at the workflow level?
6. How are timeouts and cancellation propagated?
7. What is the maximum number of simultaneous workflows and simultaneous LLM calls?
8. Should concurrency be limited globally, per execution, per agent, or per provider?
9. How is a total workflow deadline enforced?
10. How should a user cancellation request behave if an agent call is already in progress?

## C. State and persistence

1. What is the authoritative source of truth: LangGraph checkpoint, PostgreSQL execution records, or a defined combination?
2. Which state transitions must be transactional?
3. How are case snapshots made immutable?
4. How are partial agent results persisted?
5. How are event sequence numbers ordered under concurrency?
6. How will the system detect stale `running` executions?
7. What is the recovery policy for interrupted executions without a queue or worker process?
8. Can a human-paused workflow reliably resume after a server restart in the chosen deployment configuration?

## D. Failure policy

1. Which failures are retryable?
2. Should invalid structured output trigger a repair attempt, a fresh model attempt, or immediate escalation?
3. Should one failed mandatory agent block the Recommendation Agent?
4. Is any partial-result or quorum-based path justified? If so, under what explicit policy?
5. How are conflicting findings represented?
6. What happens if the Recommendation Agent fails?
7. What happens if the policy engine itself fails?
8. How are retry attempts, error codes, and final failure reasons exposed in the UI?

## E. Agent contracts and trust boundaries

1. Are inputs sufficiently narrow for each agent?
2. Are output schemas strict enough to prevent ambiguous or incomplete results?
3. Does every finding have traceable evidence?
4. Can the supervisor verify that evidence references point to fields in the immutable case snapshot?
5. Can the Recommendation Agent reference only accepted findings?
6. Are model-generated confidence values used appropriately?
7. Which checks should be deterministic rather than LLM-based?
8. How are prompt versions, model versions, and schema versions recorded?
9. How is untrusted document content isolated from instructions and tool permissions?

## F. Human review and autonomy

1. What exact conditions trigger manual review?
2. Is the policy engine deterministic and independently testable?
3. Can a human decision be submitted twice?
4. Can a reviewer change a decision after the workflow is complete? If so, how is that represented without rewriting history?
5. How is reviewer identity and permission checked?
6. How does a paused workflow resume?
7. Does automatic progression mean only recording a synthetic result, rather than performing a real banking action?
8. How are policy changes versioned and applied to new executions without changing historical outcomes?

## G. Observability and testing

1. Can a developer reconstruct the full execution from persisted events?
2. Are agent latency, token usage, retry count, and provider errors captured?
3. Can the frontend reconnect and replay missed events?
4. Are events ordered and deduplicated?
5. Can each agent be tested independently with deterministic fixtures?
6. Can orchestration be tested with mocked agents and controlled failures?
7. Are parallel execution and aggregation tested under race conditions?
8. Are human pause/resume and process-restart scenarios tested?
9. Is there a repeatable set of synthetic cases for normal, exception, and failure paths?

---

# 11. Testing strategy

The project should demonstrate both functional correctness and orchestration resilience.

## 11.1 Agent unit tests

For each agent, test:

- Valid input and expected structured output.
- Missing or malformed input.
- Empty evidence.
- Ambiguous evidence.
- Invalid model output.
- Provider timeout.
- Provider rate limit.
- Retry exhaustion.
- Evidence references that do not exist.

Use deterministic mocked LLM responses for most tests. Do not make the test suite depend on live model calls.

## 11.2 Orchestration integration tests

At minimum:

| Test scenario | Expected behaviour |
|---|---|
| All three analysis agents succeed | Recommendation Agent runs after all three complete |
| One agent is slower | Other agents can complete without waiting serially |
| One mandatory agent fails | Recommendation does not treat it as a pass |
| One agent returns invalid output | Validation failure and bounded retry/escalation |
| Two agents return conflicting findings | Conflict is preserved and policy can escalate |
| Recommendation references unknown finding | Recommendation is rejected or escalated |
| User double-clicks Start | One logical execution is created |
| SSE client disconnects | Workflow continues; events can be replayed |
| Human approval required | Workflow pauses and waits |
| Human review on exception, no exception | Workflow records eligible synthetic outcome |
| Human review on exception, exception found | Workflow pauses for review |
| Duplicate human review request | No duplicate decision is recorded |
| Server restarts during execution | Interrupted state is detected and handled according to documented recovery policy |

## 11.3 Synthetic demo cases

Prepare repeatable cases such as:

1. Clean case: all information consistent.
2. Missing document: one mandatory document absent.
3. Identity mismatch: name or date of birth differs between sources.
4. Address discrepancy: address differs but may be explainable.
5. High-risk indicator: configured synthetic risk rule is triggered.
6. Ambiguous evidence: agent should return uncertainty rather than invent a conclusion.
7. Agent failure: one provider call times out.
8. Invalid output: mocked model returns malformed or incomplete data.
9. Conflicting results: agents produce findings that require escalation.

The demo should show the trace and explain why each case reached its outcome.

---

# 12. Suggested project structure

```text
onboarding-case-reviewer/
├── apps/
│   ├── web/
│   │   └── src/
│   │       ├── components/
│   │       ├── features/
│   │       │   ├── cases/
│   │       │   ├── executions/
│   │       │   ├── agent-trace/
│   │       │   └── human-review/
│   │       ├── hooks/
│   │       └── lib/
│   └── api/
│       └── src/
│           ├── routes/
│           ├── modules/
│           │   ├── cases/
│           │   ├── executions/
│           │   ├── agents/
│           │   │   ├── document/
│           │   │   ├── identity/
│           │   │   ├── risk/
│           │   │   └── recommendation/
│           │   ├── orchestration/
│           │   ├── policies/
│           │   ├── approvals/
│           │   ├── events/
│           │   └── audit/
│           ├── persistence/
│           ├── providers/
│           └── server.ts
├── packages/
│   └── contracts/
│       ├── src/
│       │   ├── case.schema.ts
│       │   ├── agent.schema.ts
│       │   ├── finding.schema.ts
│       │   ├── workflow.schema.ts
│       │   └── event.schema.ts
├── prisma/
│   └── schema.prisma
├── tests/
│   ├── agents/
│   ├── orchestration/
│   └── integration/
├── docs/
│   └── architecture.md
├── .env.example
└── README.md
```

A shared contracts package prevents the frontend and backend from independently defining incompatible representations of cases, findings, and workflow events.

---

# 13. Implementation sequence

Do not start by building the entire UI or writing all agent prompts. Validate the orchestration design first.

| Phase | Work | Exit criteria |
|---|---|---|
| 1. Contracts | Define case, agent, finding, event, and workflow schemas | Contracts reviewed and runtime-validated |
| 2. Agent prototypes | Implement three analysis agents with mocked and real-provider adapters | Each agent has isolated tests and clear output |
| 3. Orchestration proof | Build the parallel graph, aggregation, conditional routing, and termination | Tests prove dependencies and parallel execution |
| 4. Failure handling | Add timeout, retry, invalid-output, idempotency, and failure paths | Failure scenarios pass |
| 5. Persistence | Add execution, run, finding, decision, and event records | Execution can be inspected from database |
| 6. Human review | Add pause, approval endpoint, and resume behaviour | Both autonomy modes work |
| 7. API and SSE | Add case/execution endpoints and event replay | UI can reconnect without losing trace |
| 8. Frontend | Build case forms, execution timeline, findings, and review UI | Full synthetic workflow is usable |
| 9. Evaluation | Run synthetic scenario suite and record latency/cost | Happy and exception paths are demonstrated |
| 10. Documentation | Document architecture, trade-offs, limitations, and setup | Another engineer can run and review the project |

---

# 14. Scope boundaries and non-goals

For the initial version:

- Synthetic data only.
- No real banking integrations.
- No actual account creation or financial actions.
- No production KYC/AML compliance claim.
- No microservices.
- No Kubernetes.
- No Redis or BullMQ.
- No separate background-job infrastructure.
- No autonomous agent-to-agent tool access.
- No agent with unrestricted database write access.
- No assumption that an LLM confidence score proves correctness.

These can be revisited only if a clear requirement justifies them.

---

# 15. Main architectural trade-offs to resolve before implementation

The reviewer should provide a recommendation on each of these decisions:

1. **LangGraph.js versus custom TypeScript state machine:** LangGraph offers checkpointing, graph routing, and interrupt primitives. A custom state machine may be simpler for four bounded agents, but requires us to implement and test more orchestration behaviour ourselves.
2. **Checkpoint versus database as source of truth:** Define which system owns execution state and how writes remain consistent.
3. **In-process execution versus durable worker:** The current scope avoids a job queue, but process restarts can interrupt active workflows. Define the acceptable prototype limitation and recovery behaviour.
4. **Parallel branch failure semantics:** Decide whether every analysis agent is mandatory. The proposed default is yes.
5. **Human pause/resume:** Verify that the chosen persistence/checkpoint configuration supports durable resume.
6. **Event log design:** Decide how to guarantee event ordering, replay, and deduplication.
7. **Agent output validation:** Decide how many repair/retry attempts are allowed and when invalid output becomes a workflow failure.
8. **Policy ownership:** Keep deterministic policy separate from LLM recommendation generation.
9. **Data minimisation:** Ensure each agent receives only the fields required for its task.
10. **Evaluation:** Define measurable criteria for correctness, latency, cost, and failure handling.

---

# 16. Definition of done

The design and implementation are ready for review when:

- [ ] A user can create or select a synthetic onboarding case.
- [ ] At least three specialised agents have distinct responsibilities.
- [ ] Every agent has typed input and output contracts with runtime validation.
- [ ] The supervisor controls all agent hand-offs.
- [ ] Independent agents execute concurrently.
- [ ] The recommendation agent waits for valid prerequisite results.
- [ ] Failed or invalid agent results cannot silently become successful empty results.
- [ ] Retry, timeout, and idempotency behaviour is defined and tested.
- [ ] The recommendation cites accepted findings.
- [ ] A deterministic policy gate handles exceptions.
- [ ] Both autonomy modes work.
- [ ] Human review can pause and resume the workflow.
- [ ] Workflow events and agent attempts are persisted.
- [ ] The frontend can display and replay the execution trace.
- [ ] The system handles SSE disconnects without losing workflow history.
- [ ] Synthetic edge cases demonstrate normal, exception, and failure paths.
- [ ] The limitations of in-process execution without a job queue are documented.
- [ ] No real customer data or real banking actions are used.

## Final review focus

The most important question is not whether the application can call four agents. It is whether the orchestration layer can **prove which agent ran, why it ran, what evidence it received, what it returned, whether that output was accepted, what happened when it failed, why the next stage was allowed to run, and how the final recommendation was reached**.

The architecture should be judged primarily on those properties.
