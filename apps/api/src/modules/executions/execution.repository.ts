import {
  CaseDetailSchema,
  type AgentError,
  type ApprovalEvent,
  type AgentFinding,
  type AgentStatus,
  type AutonomyMode,
  type CaseDetail,
  type ExecutionFailure,
  type PolicyEvaluation,
  type PolicyReasonCode,
  type RecommendationOutcome,
  type ReviewAction,
  type SubmitReviewRequest,
  type SyntheticOutcome,
  type TokenUsage,
  type WorkflowEvent,
  type WorkflowEventType,
  type WorkflowStatus,
} from "@onboarding/contracts";
import type pg from "pg";
import { withTransaction } from "../../persistence/db";

export async function createExecution(pool: pg.Pool, caseSnapshot: CaseDetail, autonomyMode: AutonomyMode): Promise<string> {
  return (await createExecutionOnce(pool, caseSnapshot, autonomyMode, null)).executionId;
}

/**
 * Creates an execution, or returns the one already created for this case and idempotency key. The UNIQUE constraint
 * decides a concurrent race: the losing insert waits for the winner to commit, does nothing, and then reads its row.
 * A null key always creates a new execution.
 */
export async function createExecutionOnce(
  pool: pg.Pool,
  caseSnapshot: CaseDetail,
  autonomyMode: AutonomyMode,
  idempotencyKey: string | null,
): Promise<{ executionId: string; created: boolean; autonomyMode: AutonomyMode }> {
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO workflow_executions (case_id, case_snapshot, autonomy_mode, status, idempotency_key)
     VALUES ($1, $2, $3, 'initialising', $4)
     ON CONFLICT (case_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [caseSnapshot.id, caseSnapshot, autonomyMode, idempotencyKey],
  );
  if (inserted.rows[0]) return { executionId: inserted.rows[0].id, created: true, autonomyMode };
  const { rows } = await pool.query<{ id: string; autonomy_mode: AutonomyMode }>(
    "SELECT id, autonomy_mode FROM workflow_executions WHERE case_id = $1 AND idempotency_key = $2",
    [caseSnapshot.id, idempotencyKey],
  );
  return { executionId: rows[0]!.id, created: false, autonomyMode: rows[0]!.autonomy_mode };
}

/** What a graph node needs to work on an execution. */
export async function loadExecutionForRun(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query(
    "SELECT case_id, case_snapshot, autonomy_mode, started_at FROM workflow_executions WHERE id = $1",
    [executionId],
  );
  const row = rows[0];
  if (!row) throw new Error(`Execution ${executionId} not found`);
  return {
    id: executionId,
    caseId: row.case_id as string,
    caseSnapshot: CaseDetailSchema.parse(row.case_snapshot),
    autonomyMode: row.autonomy_mode as AutonomyMode,
    startedAt: row.started_at as Date,
  };
}

/** Appends an event with the next per-execution sequence number. The row lock orders concurrent writers until commit. */
export async function appendEvent(
  client: pg.ClientBase,
  executionId: string,
  type: WorkflowEventType,
  payload: Record<string, unknown>,
  agentId?: string,
): Promise<void> {
  await client.query(
    `WITH seq AS (
       UPDATE workflow_executions SET last_event_sequence = last_event_sequence + 1
        WHERE id = $1
        RETURNING last_event_sequence
     )
     INSERT INTO workflow_events (execution_id, sequence_number, event_type, agent_id, payload)
     SELECT $1::uuid, last_event_sequence, $2::text, $3::text, $4::jsonb FROM seq`,
    [executionId, type, agentId ?? null, payload],
  );
}

/** Moves an `initialising` execution to `running`. Does nothing if it already moved on. */
export async function markExecutionRunning(pool: pg.Pool, executionId: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE workflow_executions SET status = 'running'
        WHERE id = $1 AND status = 'initialising'
        RETURNING case_id, autonomy_mode`,
      [executionId],
    );
    if (rows[0]) {
      await appendEvent(client, executionId, "execution_started", {
        caseId: rows[0].case_id,
        autonomyMode: rows[0].autonomy_mode,
      });
    }
  });
}

/** Moves a `running` execution to `waiting_for_review` with its event. Does nothing if it already moved on. */
export async function markWaitingForReview(pool: pg.Pool, executionId: string, reasonCodes: PolicyReasonCode[]): Promise<void> {
  await withTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      "UPDATE workflow_executions SET status = 'waiting_for_review' WHERE id = $1 AND status = 'running'",
      [executionId],
    );
    if (rowCount) {
      await appendEvent(client, executionId, "human_review_required", { reasonCodes });
    }
  });
}

/** Moves an unfinished execution to a terminal status. Does nothing if it is already terminal. */
export async function finishExecution(
  pool: pg.Pool,
  executionId: string,
  status: Extract<WorkflowStatus, "completed" | "completed_with_manual_review" | "failed" | "blocked">,
  payload: Record<string, unknown>,
): Promise<void> {
  const eventTypes = {
    completed: "execution_completed",
    completed_with_manual_review: "execution_completed",
    failed: "execution_failed",
    blocked: "execution_blocked",
  } as const;
  await withTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `UPDATE workflow_executions SET status = $2, completed_at = now()
        WHERE id = $1 AND status IN ('initialising', 'running', 'waiting_for_review')`,
      [executionId, status],
    );
    if (rowCount) {
      await appendEvent(client, executionId, eventTypes[status], { status, ...payload });
    }
  });
}

/** Executions left `initialising` or `running`, oldest first: at startup, a previous process was running them. */
export async function listStaleExecutionIds(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    "SELECT id FROM workflow_executions WHERE status IN ('initialising', 'running') ORDER BY started_at",
  );
  return rows.map((row) => row.id);
}

/**
 * Moves an `initialising` or `running` execution to `interrupted` (ADR 0003). Its unfinished agent runs become `failed`
 * with `INTERRUPTED_BY_RESTART`, and `execution_interrupted` commits in the same transaction as the status, so an
 * event stream that reads the terminal status always finds the event. Returns false if the execution had moved on.
 */
export async function interruptExecution(pool: pg.Pool, executionId: string): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query<{ status: WorkflowStatus }>(
      "SELECT status FROM workflow_executions WHERE id = $1 FOR UPDATE",
      [executionId],
    );
    const previousStatus = rows[0]?.status;
    if (previousStatus !== "initialising" && previousStatus !== "running") return false;

    await client.query("UPDATE workflow_executions SET status = 'interrupted', completed_at = now() WHERE id = $1", [
      executionId,
    ]);
    const error: AgentError = {
      code: "INTERRUPTED_BY_RESTART",
      message: "The API restarted before this attempt finished",
      retryable: true,
    };
    const runs = await client.query<{ id: string }>(
      `UPDATE agent_runs SET status = 'failed', error = $2, completed_at = now()
        WHERE execution_id = $1 AND status IN ('pending', 'running')
        RETURNING id`,
      [executionId, error],
    );
    await appendEvent(client, executionId, "execution_interrupted", {
      status: "interrupted",
      reason: "INTERRUPTED_BY_RESTART",
      message: "The API restarted while this review was running",
      previousStatus,
      interruptedAgentRunIds: runs.rows.map((run) => run.id),
    });
    return true;
  });
}

/** Review decisions that are recorded while their execution still waits: the process died before resuming the graph. */
export async function listUnresumedReviewDecisions(pool: pg.Pool) {
  const { rows } = await pool.query<{ executionId: string; approvalEventId: string; action: ReviewAction }>(
    `SELECT a.execution_id AS "executionId", a.id AS "approvalEventId", a.action
       FROM approval_events a JOIN workflow_executions e ON e.id = a.execution_id
      WHERE e.status = 'waiting_for_review'
      ORDER BY a.created_at`,
  );
  return rows;
}

/** Records the `findings_aggregated` event once, while the execution is still running. */
export async function recordAggregation(
  pool: pg.Pool,
  executionId: string,
  agents: { agentId: string; agentRunId: string; status: string }[],
): Promise<void> {
  await withTransaction(pool, async (client) => {
    const running = await client.query("SELECT 1 FROM workflow_executions WHERE id = $1 AND status = 'running' FOR UPDATE", [
      executionId,
    ]);
    if (!running.rowCount) return;
    const recorded = await client.query(
      "SELECT 1 FROM workflow_events WHERE execution_id = $1 AND event_type = 'findings_aggregated'",
      [executionId],
    );
    if (recorded.rowCount) return;
    const { rows } = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM findings WHERE execution_id = $1",
      [executionId],
    );
    await appendEvent(client, executionId, "findings_aggregated", { agents, findingCount: rows[0]!.count });
  });
}

/** Every attempt of one agent in an execution, oldest first. */
export async function listAgentAttempts(pool: pg.Pool, executionId: string, agentId: string) {
  const { rows } = await pool.query<{ id: string; attempt: number; status: AgentStatus; error: AgentError | null }>(
    "SELECT id, attempt, status, error FROM agent_runs WHERE execution_id = $1 AND agent_id = $2 ORDER BY attempt",
    [executionId, agentId],
  );
  return rows;
}

/** Inserts the next attempt (`max + 1`) as `running` with its start event, so earlier attempts are never touched. */
export async function startAgentRun(
  pool: pg.Pool,
  run: {
    executionId: string;
    agentId: string;
    agentVersion: string;
    promptVersion: string;
    schemaVersion: string;
    input: unknown;
    startedEvent?: WorkflowEventType;
    eventPayload?: Record<string, unknown>;
  },
): Promise<{ id: string; attempt: number }> {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string; attempt: number }>(
      `INSERT INTO agent_runs (execution_id, agent_id, attempt, status, agent_version, prompt_version, schema_version, input_snapshot)
       SELECT $1::uuid, $2::text, coalesce(max(attempt), 0) + 1, 'running', $3::text, $4::text, $5::text, $6::jsonb
         FROM agent_runs WHERE execution_id = $1::uuid AND agent_id = $2::text
       RETURNING id, attempt`,
      [run.executionId, run.agentId, run.agentVersion, run.promptVersion, run.schemaVersion, JSON.stringify(run.input)],
    );
    const started = rows[0]!;
    await appendEvent(
      client,
      run.executionId,
      run.startedEvent ?? "agent_started",
      { agentRunId: started.id, attempt: started.attempt, ...run.eventPayload },
      run.agentId,
    );
    return started;
  });
}

export async function completeAgentRun(
  pool: pg.Pool,
  run: { id: string; executionId: string; agentId: string; attempt: number },
  result: { output: { findings: AgentFinding[] }; model?: string; durationMs: number; tokenUsage?: TokenUsage | null },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE agent_runs SET status = 'completed', output = $2, model = $3, duration_ms = $4, token_usage = $5, completed_at = now()
        WHERE id = $1`,
      [run.id, result.output, result.model ?? null, result.durationMs, result.tokenUsage ?? null],
    );
    for (const finding of result.output.findings) {
      await client.query(
        `INSERT INTO findings (execution_id, agent_run_id, agent_id, code, severity, description, evidence_references)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          run.executionId,
          run.id,
          run.agentId,
          finding.code,
          finding.severity,
          finding.description,
          JSON.stringify(finding.evidenceReferences),
        ],
      );
    }
    await appendEvent(
      client,
      run.executionId,
      "agent_completed",
      { agentRunId: run.id, attempt: run.attempt, findingCount: result.output.findings.length },
      run.agentId,
    );
  });
}

export async function failAgentRun(
  pool: pg.Pool,
  run: { id: string; executionId: string; agentId: string; attempt: number },
  error: AgentError,
  durationMs: number,
  outcome: { status: Extract<AgentStatus, "failed" | "timed_out">; willRetry: boolean; tokenUsage?: TokenUsage | null },
): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE agent_runs SET status = $2, error = $3, duration_ms = $4, token_usage = $5, completed_at = now()
        WHERE id = $1`,
      [run.id, outcome.status, error, durationMs, outcome.tokenUsage ?? null],
    );
    await appendEvent(
      client,
      run.executionId,
      "agent_failed",
      { agentRunId: run.id, attempt: run.attempt, status: outcome.status, error, willRetry: outcome.willRetry },
      run.agentId,
    );
  });
}

/** Completes the recommendation run and records the accepted recommendation and its event in one transaction. */
export async function completeRecommendationRun(
  pool: pg.Pool,
  run: { id: string; executionId: string; agentId: string; attempt: number },
  result: {
    output: { outcome: RecommendationOutcome; rationale: string; unresolvedIssues: string[]; citedFindingIds: string[] };
    model?: string;
    promptVersion: string;
    schemaVersion: string;
    durationMs: number;
    tokenUsage?: TokenUsage | null;
  },
): Promise<void> {
  const { output } = result;
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE agent_runs SET status = 'completed', output = $2, model = $3, duration_ms = $4, token_usage = $5, completed_at = now()
        WHERE id = $1`,
      [run.id, output, result.model ?? null, result.durationMs, result.tokenUsage ?? null],
    );
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO decisions (execution_id, agent_run_id, recommendation, rationale, unresolved_issues, cited_finding_ids,
                              model, prompt_version, schema_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        run.executionId,
        run.id,
        output.outcome,
        output.rationale,
        JSON.stringify(output.unresolvedIssues),
        JSON.stringify(output.citedFindingIds),
        result.model ?? null,
        result.promptVersion,
        result.schemaVersion,
      ],
    );
    await appendEvent(
      client,
      run.executionId,
      "recommendation_completed",
      {
        agentRunId: run.id,
        attempt: run.attempt,
        decisionId: rows[0]!.id,
        outcome: output.outcome,
        citedFindingIds: output.citedFindingIds,
      },
      run.agentId,
    );
  });
}

export async function findRecommendation(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query("SELECT * FROM decisions WHERE execution_id = $1", [executionId]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    agentRunId: row.agent_run_id,
    outcome: row.recommendation,
    rationale: row.rationale,
    unresolvedIssues: row.unresolved_issues,
    citedFindingIds: row.cited_finding_ids,
    model: row.model,
    promptVersion: row.prompt_version,
    schemaVersion: row.schema_version,
    createdAt: row.created_at.toISOString(),
  };
}

/** Every attempt's agent, status, and error code: the agent facts the policy gate reads. */
export async function listAgentRunOutcomes(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query<{ agentId: string; status: AgentStatus; errorCode: string | null }>(
    `SELECT agent_id AS "agentId", status, error->>'code' AS "errorCode"
       FROM agent_runs WHERE execution_id = $1 ORDER BY started_at, agent_id, attempt`,
    [executionId],
  );
  return rows;
}

/** Records the policy evaluation and its `policy_evaluated` event once per execution, in one transaction. */
export async function recordPolicyEvaluation(
  pool: pg.Pool,
  executionId: string,
  policy: { evaluation: PolicyEvaluation; decisionId: string | null; syntheticOutcome: SyntheticOutcome | null },
): Promise<void> {
  const { evaluation } = policy;
  await withTransaction(pool, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO policy_evaluations (execution_id, decision_id, policy_version, requires_human_review, reason_codes,
                                       synthetic_outcome, evaluated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (execution_id) DO NOTHING
       RETURNING id`,
      [
        executionId,
        policy.decisionId,
        evaluation.policyVersion,
        evaluation.requiresHumanReview,
        JSON.stringify(evaluation.reasonCodes),
        policy.syntheticOutcome,
        evaluation.evaluatedAt,
      ],
    );
    if (!rows[0]) return;
    await appendEvent(client, executionId, "policy_evaluated", {
      policyEvaluationId: rows[0].id,
      policyVersion: evaluation.policyVersion,
      requiresHumanReview: evaluation.requiresHumanReview,
      reasonCodes: evaluation.reasonCodes,
      syntheticOutcome: policy.syntheticOutcome,
    });
  });
}

export async function findPolicyEvaluation(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query("SELECT * FROM policy_evaluations WHERE execution_id = $1", [executionId]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id as string,
    decisionId: row.decision_id as string | null,
    requiresHumanReview: row.requires_human_review as boolean,
    reasonCodes: row.reason_codes as PolicyReasonCode[],
    policyVersion: row.policy_version as string,
    evaluatedAt: (row.evaluated_at as Date).toISOString(),
    syntheticOutcome: row.synthetic_outcome as SyntheticOutcome | null,
  };
}

function toApprovalEvent(row: Record<string, unknown>): ApprovalEvent {
  return {
    id: row.id as string,
    executionId: row.execution_id as string,
    reviewerId: row.reviewer_id as string,
    action: row.action as ReviewAction,
    comments: row.comments as string | null,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

export type ReviewDecisionResult =
  | { recorded: ApprovalEvent }
  | { rejected: "not_found" | "already_decided" | "not_waiting_for_review" };

/**
 * Records the one human decision for an execution that is waiting for review, with its `human_decision_recorded`
 * event, in one transaction. The row lock serialises concurrent submissions; the UNIQUE constraint backs it up.
 */
export async function recordReviewDecision(
  pool: pg.Pool,
  executionId: string,
  review: SubmitReviewRequest,
): Promise<ReviewDecisionResult> {
  return withTransaction(pool, async (client) => {
    const execution = await client.query<{ status: WorkflowStatus }>(
      "SELECT status FROM workflow_executions WHERE id = $1 FOR UPDATE",
      [executionId],
    );
    if (!execution.rows[0]) return { rejected: "not_found" };
    const existing = await client.query("SELECT 1 FROM approval_events WHERE execution_id = $1", [executionId]);
    if (existing.rowCount) return { rejected: "already_decided" };
    if (execution.rows[0].status !== "waiting_for_review") return { rejected: "not_waiting_for_review" };

    const { rows } = await client.query(
      `INSERT INTO approval_events (execution_id, reviewer_id, action, comments)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [executionId, review.reviewerId, review.action, review.comments || null],
    );
    const recorded = toApprovalEvent(rows[0]);
    await appendEvent(client, executionId, "human_decision_recorded", {
      approvalEventId: recorded.id,
      action: recorded.action,
      reviewerId: recorded.reviewerId,
    });
    return { recorded };
  });
}

export async function findApprovalEvent(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query("SELECT * FROM approval_events WHERE execution_id = $1", [executionId]);
  return rows[0] ? toApprovalEvent(rows[0]) : null;
}

/** Sums the usage of the attempts that reported any; null when none did. */
function totalTokenUsage(usages: (TokenUsage | null)[]): TokenUsage | null {
  const reported = usages.filter((usage) => usage !== null);
  if (!reported.length) return null;
  return reported.reduce((sum, usage) => ({
    promptTokens: sum.promptTokens + usage.promptTokens,
    completionTokens: sum.completionTokens + usage.completionTokens,
    totalTokens: sum.totalTokens + usage.totalTokens,
  }));
}

export async function findExecution(pool: pg.Pool, executionId: string) {
  // Latency stops when the run paused for review, so time spent waiting for a person is not counted.
  const { rows } = await pool.query(
    `SELECT id, case_id, case_snapshot->>'reference' AS case_reference, autonomy_mode, status, started_at, completed_at,
            round(extract(epoch FROM coalesce(
              (SELECT min(w.created_at) FROM workflow_events w
                WHERE w.execution_id = e.id AND w.event_type = 'human_review_required'),
              e.completed_at
            ) - e.started_at) * 1000)::int AS latency_ms
       FROM workflow_executions e WHERE id = $1`,
    [executionId],
  );
  const row = rows[0];
  if (!row) return null;
  const runs = await pool.query("SELECT * FROM agent_runs WHERE execution_id = $1 ORDER BY started_at, agent_id, attempt", [
    executionId,
  ]);
  const failed = await pool.query<{ reason: ExecutionFailure["reason"]; message: string }>(
    `SELECT payload->>'reason' AS reason, payload->>'message' AS message FROM workflow_events
      WHERE execution_id = $1 AND event_type IN ('execution_failed', 'execution_interrupted')`,
    [executionId],
  );
  return {
    id: row.id,
    caseId: row.case_id,
    caseReference: row.case_reference,
    autonomyMode: row.autonomy_mode,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
    failure: failed.rows[0] ?? null,
    metrics: {
      latencyMs: row.latency_ms,
      retryCount: runs.rows.filter((run) => run.attempt > 1).length,
      tokenUsage: totalTokenUsage(runs.rows.map((run) => run.token_usage)),
    },
    agentRuns: runs.rows.map((run) => ({
      id: run.id,
      agentId: run.agent_id,
      attempt: run.attempt,
      status: run.status,
      agentVersion: run.agent_version,
      promptVersion: run.prompt_version,
      schemaVersion: run.schema_version,
      model: run.model,
      durationMs: run.duration_ms,
      tokenUsage: run.token_usage,
      error: run.error,
      startedAt: run.started_at.toISOString(),
      completedAt: run.completed_at?.toISOString() ?? null,
    })),
    recommendation: await findRecommendation(pool, executionId),
    policyEvaluation: await findPolicyEvaluation(pool, executionId),
    reviewDecision: await findApprovalEvent(pool, executionId),
  };
}

/** A case's executions, newest first, with the recommended outcome and the reviewer's action where recorded. */
export async function listCaseExecutions(pool: pg.Pool, caseId: string) {
  const { rows } = await pool.query(
    `SELECT e.id, e.autonomy_mode, e.status, e.started_at, e.completed_at, d.recommendation, a.action AS review_action
       FROM workflow_executions e
       LEFT JOIN decisions d ON d.execution_id = e.id
       LEFT JOIN approval_events a ON a.execution_id = e.id
      WHERE e.case_id = $1
      ORDER BY e.started_at DESC, e.id`,
    [caseId],
  );
  return rows.map((row) => ({
    id: row.id,
    autonomyMode: row.autonomy_mode,
    status: row.status,
    recommendation: row.recommendation,
    reviewAction: row.review_action,
    startedAt: row.started_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
  }));
}

export async function findExecutionStatus(pool: pg.Pool, executionId: string): Promise<WorkflowStatus | null> {
  const { rows } = await pool.query<{ status: WorkflowStatus }>("SELECT status FROM workflow_executions WHERE id = $1", [
    executionId,
  ]);
  return rows[0]?.status ?? null;
}

/**
 * Persisted events with a sequence number above `afterSequence`, in order. Sequence numbers are handed out under the
 * execution row lock, so they commit in order and a read always sees a gap-free prefix of the log.
 */
export async function listEventsAfter(pool: pg.Pool, executionId: string, afterSequence: number): Promise<WorkflowEvent[]> {
  const { rows } = await pool.query(
    `SELECT id, sequence_number, event_type, agent_id, payload, created_at FROM workflow_events
      WHERE execution_id = $1 AND sequence_number > $2 ORDER BY sequence_number`,
    [executionId, afterSequence],
  );
  return rows.map((row) => ({
    id: row.id,
    executionId,
    sequenceNumber: row.sequence_number,
    type: row.event_type,
    timestamp: row.created_at.toISOString(),
    ...(row.agent_id === null ? {} : { agentId: row.agent_id }),
    payload: row.payload,
  }));
}

export async function listFindings(pool: pg.Pool, executionId: string) {
  const { rows } = await pool.query("SELECT * FROM findings WHERE execution_id = $1 ORDER BY created_at, code, id", [
    executionId,
  ]);
  return rows.map((row) => ({
    id: row.id,
    executionId: row.execution_id,
    agentRunId: row.agent_run_id,
    agentId: row.agent_id,
    code: row.code,
    severity: row.severity,
    description: row.description,
    evidenceReferences: row.evidence_references,
  }));
}
