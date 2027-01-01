import { CaseDetailSchema, ExecutionSummarySchema, type AutonomyMode } from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Agent } from "../src/modules/agents/agent";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import { identityConsistencyAgent } from "../src/modules/agents/identity/identity-consistency.agent";
import { createDefaultRecommendationAgent } from "../src/modules/agents/recommendation/recommendation.agent";
import { riskIndicatorAgent } from "../src/modules/agents/risk/risk-indicator.agent";
import { findCase } from "../src/modules/cases/case.repository";
import {
  completeAgentRun,
  createExecution,
  findExecution,
  markExecutionRunning,
  recordReviewDecision,
  startAgentRun,
} from "../src/modules/executions/execution.repository";
import { createReviewWorkflow } from "../src/modules/orchestration/review-workflow";
import { recoverExecutions } from "../src/modules/orchestration/startup-recovery";
import { createTestPool, createTestSchema } from "./global-setup";
import { snapshotOf } from "./snapshot";

// Recovery scans every execution in its schema. The shared test schema has other files' runs in flight, so this file
// uses a schema of its own.
let schema: Awaited<ReturnType<typeof createTestSchema>>;
let pool: pg.Pool;

beforeAll(async () => {
  schema = await createTestSchema();
  pool = createTestPool(schema.schema);
});

afterAll(async () => {
  await pool?.end();
  await schema?.drop();
});

async function newExecution(reference: string, autonomyMode: AutonomyMode) {
  return createExecution(pool, CaseDetailSchema.parse(await findCase(pool, snapshotOf(reference).id)), autonomyMode);
}

async function runReview(reference: string, autonomyMode: AutonomyMode) {
  const executionId = await newExecution(reference, autonomyMode);
  await createReviewWorkflow(pool).run(executionId);
  return executionId;
}

async function events(executionId: string) {
  const { rows } = await pool.query(
    "SELECT event_type, payload FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
    [executionId],
  );
  return rows as { event_type: string; payload: Record<string, unknown> }[];
}

async function summary(executionId: string) {
  return ExecutionSummarySchema.parse(await findExecution(pool, executionId));
}

/** Starts an agent attempt the way a node does, as a process that is then killed would leave it. */
function startAttempt(executionId: string, agentId: string) {
  return startAgentRun(pool, {
    executionId,
    agentId,
    agentVersion: "1.0.0",
    promptVersion: "n/a",
    schemaVersion: "test",
    input: {},
  });
}

function countingAgents() {
  const calls = { count: 0 };
  const counted = <Input, Output>(agent: Agent<Input, Output>): Agent<Input, Output> => ({
    ...agent,
    run: (input, context) => {
      calls.count++;
      return agent.run(input, context);
    },
  });
  const agents = {
    documentCompleteness: counted(documentCompletenessAgent),
    identityConsistency: counted(identityConsistencyAgent),
    riskIndicator: counted(riskIndicatorAgent),
    recommendation: counted(createDefaultRecommendationAgent()),
  };
  return { agents, calls };
}

describe("startup recovery", () => {
  it("interrupts executions a previous process left initialising or running, and leaves the others alone", async () => {
    const initialising = await newExecution("SYN-0001", "human_review_on_exception");
    // A process died mid-run: one agent finished, another was still working.
    const running = await newExecution("SYN-0003", "human_review_on_exception");
    await markExecutionRunning(pool, running);
    const finished = await startAttempt(running, "document_completeness");
    await completeAgentRun(pool, { ...finished, executionId: running, agentId: "document_completeness" }, {
      output: { findings: [] },
      durationMs: 5,
    });
    const unfinished = await startAttempt(running, "identity_consistency");
    const waiting = await runReview("SYN-0001", "human_approval_required");
    const completed = await runReview("SYN-0001", "human_review_on_exception");
    const untouched = { waiting: await events(waiting), completed: await events(completed) };

    expect(await recoverExecutions(pool, createReviewWorkflow(pool))).toEqual({ interrupted: [initialising, running], resumed: [] });

    const interruptedRun = await summary(running);
    expect(interruptedRun).toMatchObject({
      status: "interrupted",
      failure: { reason: "INTERRUPTED_BY_RESTART", message: "The API restarted while this review was running" },
    });
    expect(interruptedRun.completedAt).not.toBeNull();
    expect(interruptedRun.agentRuns.map((run) => [run.agentId, run.status, run.error?.code ?? null])).toEqual([
      ["document_completeness", "completed", null],
      ["identity_consistency", "failed", "INTERRUPTED_BY_RESTART"],
    ]);
    expect((await events(running)).map((event) => event.event_type)).toEqual([
      "execution_started",
      "agent_started",
      "agent_completed",
      "agent_started",
      "execution_interrupted",
    ]);
    expect((await events(running)).at(-1)?.payload).toEqual({
      status: "interrupted",
      reason: "INTERRUPTED_BY_RESTART",
      message: "The API restarted while this review was running",
      previousStatus: "running",
      interruptedAgentRunIds: [unfinished.id],
    });

    expect((await summary(initialising)).status).toBe("interrupted");
    expect(await events(initialising)).toEqual([
      expect.objectContaining({
        event_type: "execution_interrupted",
        payload: expect.objectContaining({ previousStatus: "initialising", interruptedAgentRunIds: [] }),
      }),
    ]);

    expect((await summary(waiting)).status).toBe("waiting_for_review");
    expect((await summary(completed)).status).toBe("completed");
    expect({ waiting: await events(waiting), completed: await events(completed) }).toEqual(untouched);

    // A second startup finds nothing left to do.
    expect(await recoverExecutions(pool, createReviewWorkflow(pool))).toEqual({ interrupted: [], resumed: [] });
    expect(await events(running)).toHaveLength(5);
  });

  it("never interrupts an execution that this process is running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const workflow = createReviewWorkflow(pool, {
      documentCompleteness: {
        ...documentCompletenessAgent,
        run: async (input, context) => {
          await gate;
          return documentCompletenessAgent.run(input, context);
        },
      },
    });
    const executionId = await newExecution("SYN-0001", "human_review_on_exception");
    const run = workflow.run(executionId);
    try {
      for (let i = 0; i < 150 && (await summary(executionId)).agentRuns.length < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect((await summary(executionId)).status).toBe("running");

      expect(await recoverExecutions(pool, workflow)).toEqual({ interrupted: [], resumed: [] });
    } finally {
      release();
      await run;
    }
    expect((await summary(executionId)).status).toBe("completed");
    expect((await events(executionId)).map((event) => event.event_type)).not.toContain("execution_interrupted");
  });

  it("resumes a recorded decision that the previous process never resumed, without invoking any agent again", async () => {
    const executionId = await runReview("SYN-0003", "human_approval_required");
    // The decision committed, then the process died before it resumed the graph.
    const decision = await recordReviewDecision(pool, executionId, { action: "approve", reviewerId: "synthetic-reviewer-09" });
    if (!("recorded" in decision)) throw new Error("The decision was not recorded");
    const before = await events(executionId);
    const { agents, calls } = countingAgents();

    expect(await recoverExecutions(pool, createReviewWorkflow(pool, agents))).toEqual({ interrupted: [], resumed: [executionId] });

    const resumed = await summary(executionId);
    expect(resumed).toMatchObject({ status: "completed_with_manual_review", reviewDecision: { action: "approve" } });
    expect(resumed.agentRuns).toHaveLength(4);
    expect(calls.count).toBe(0);
    const after = await events(executionId);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length)).toEqual([
      {
        event_type: "execution_completed",
        payload: { status: "completed_with_manual_review", reviewAction: "approve", approvalEventId: decision.recorded.id },
      },
    ]);
  });
});
