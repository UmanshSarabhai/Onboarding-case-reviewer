import { randomUUID } from "node:crypto";
import { ApprovalEventSchema, CaseDetailSchema, ExecutionSummarySchema, type AutonomyMode } from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp } from "../src/app";
import type { Agent } from "../src/modules/agents/agent";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import { identityConsistencyAgent } from "../src/modules/agents/identity/identity-consistency.agent";
import { createDefaultRecommendationAgent } from "../src/modules/agents/recommendation/recommendation.agent";
import { riskIndicatorAgent } from "../src/modules/agents/risk/risk-indicator.agent";
import { findCase } from "../src/modules/cases/case.repository";
import { createExecution } from "../src/modules/executions/execution.repository";
import { createReviewWorkflow, type ReviewAgents } from "../src/modules/orchestration/review-workflow";
import { createTestPool } from "./global-setup";
import { snapshotOf } from "./snapshot";

let pool: pg.Pool;
let app: ReturnType<typeof buildApp>;

beforeAll(() => {
  pool = createTestPool(inject("testSchema"));
  app = buildApp(pool);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

/** Runs a review on `db` until the graph ends or pauses, and returns its execution ID. */
async function runReview(db: pg.Pool, reference: string, autonomyMode: AutonomyMode) {
  const snapshot = CaseDetailSchema.parse(await findCase(db, snapshotOf(reference).id));
  const executionId = await createExecution(db, snapshot, autonomyMode);
  await createReviewWorkflow(db).run(executionId);
  return executionId;
}

function submitReview(testApp: ReturnType<typeof buildApp>, executionId: string, payload: Record<string, unknown>) {
  return testApp.inject({ method: "POST", url: `/api/executions/${executionId}/review`, payload });
}

async function summaryOf(testApp: ReturnType<typeof buildApp>, executionId: string) {
  return ExecutionSummarySchema.parse((await testApp.inject({ method: "GET", url: `/api/executions/${executionId}` })).json());
}

async function events(executionId: string) {
  const { rows } = await pool.query(
    "SELECT event_type, payload FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
    [executionId],
  );
  return rows as { event_type: string; payload: Record<string, unknown> }[];
}

async function approvalCount(executionId: string) {
  const { rows } = await pool.query("SELECT count(*)::int AS count FROM approval_events WHERE execution_id = $1", [executionId]);
  return rows[0].count as number;
}

/** Agents that count their calls, to prove a resumed graph never invokes them again. */
function countingAgents() {
  const calls = { count: 0 };
  const counted = <Input, Output>(agent: Agent<Input, Output>): Agent<Input, Output> => ({
    ...agent,
    run: (input, context) => {
      calls.count++;
      return agent.run(input, context);
    },
  });
  const agents: ReviewAgents = {
    documentCompleteness: counted(documentCompletenessAgent),
    identityConsistency: counted(identityConsistencyAgent),
    riskIndicator: counted(riskIndicatorAgent),
    recommendation: counted(createDefaultRecommendationAgent()),
  };
  return { agents, calls };
}

describe("human review pause", () => {
  it("pauses in approval-required mode even when there is no exception", async () => {
    const executionId = await runReview(pool, "SYN-0001", "human_approval_required");

    const summary = await summaryOf(app, executionId);
    expect(summary).toMatchObject({ status: "waiting_for_review", completedAt: null, reviewDecision: null });
    expect(summary.recommendation?.outcome).toBe("approve");
    expect(summary.policyEvaluation?.reasonCodes).toEqual(["APPROVAL_REQUIRED_BY_MODE"]);
    expect((await events(executionId)).slice(-2)).toEqual([
      expect.objectContaining({ event_type: "policy_evaluated" }),
      { event_type: "human_review_required", payload: { reasonCodes: ["APPROVAL_REQUIRED_BY_MODE"] } },
    ]);
  });

  it("pauses in review-on-exception mode when an exception is found", async () => {
    const executionId = await runReview(pool, "SYN-0005", "human_review_on_exception");

    const summary = await summaryOf(app, executionId);
    expect(summary.status).toBe("waiting_for_review");
    expect(summary.policyEvaluation?.reasonCodes).toEqual(["HIGH_RISK_INDICATOR", "RECOMMENDATION_NOT_APPROVE"]);
    expect((await events(executionId)).at(-1)?.event_type).toBe("human_review_required");
  });
});

describe("POST /api/executions/:executionId/review", () => {
  it("records the decision, resumes the graph, and completes with manual review without re-running agents", async () => {
    const executionId = await runReview(pool, "SYN-0003", "human_review_on_exception");
    const before = await events(executionId);
    const { agents, calls } = countingAgents();
    const countingApp = buildApp(pool, { agents });
    try {
      const response = await submitReview(countingApp, executionId, {
        action: "reject",
        comments: "  Synthetic reviewer comment.  ",
        reviewerId: "synthetic-reviewer-01",
      });
      expect(response.statusCode).toBe(201);
      const decision = ApprovalEventSchema.parse(response.json());
      expect(decision).toMatchObject({
        executionId,
        action: "reject",
        comments: "Synthetic reviewer comment.",
        reviewerId: "synthetic-reviewer-01",
      });

      const summary = await summaryOf(countingApp, executionId);
      expect(summary.status).toBe("completed_with_manual_review");
      expect(summary.completedAt).not.toBeNull();
      expect(summary.reviewDecision).toEqual(decision);
      expect(summary.agentRuns).toHaveLength(4);
      expect(calls.count).toBe(0);

      const after = await events(executionId);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.slice(before.length)).toEqual([
        {
          event_type: "human_decision_recorded",
          payload: { approvalEventId: decision.id, action: "reject", reviewerId: "synthetic-reviewer-01" },
        },
        {
          event_type: "execution_completed",
          payload: { status: "completed_with_manual_review", reviewAction: "reject", approvalEventId: decision.id },
        },
      ]);
    } finally {
      await countingApp.close();
    }
  });

  it("records only one decision when the same review is submitted twice", async () => {
    const executionId = await runReview(pool, "SYN-0001", "human_approval_required");
    const review = { action: "approve", reviewerId: "synthetic-reviewer-02" };

    expect((await submitReview(app, executionId, review)).statusCode).toBe(201);
    const duplicate = await submitReview(app, executionId, { ...review, action: "reject" });

    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toEqual({ error: "A review decision is already recorded for this execution" });
    expect(await approvalCount(executionId)).toBe(1);
    const summary = await summaryOf(app, executionId);
    expect(summary).toMatchObject({ status: "completed_with_manual_review", reviewDecision: { action: "approve" } });
    const types = (await events(executionId)).map((event) => event.event_type);
    expect(types.filter((type) => type === "human_decision_recorded")).toHaveLength(1);
    expect(types.filter((type) => type === "execution_completed")).toHaveLength(1);
  });

  it("records only one decision when two reviews arrive at the same time", async () => {
    const executionId = await runReview(pool, "SYN-0001", "human_approval_required");

    const responses = await Promise.all([
      submitReview(app, executionId, { action: "approve", reviewerId: "synthetic-reviewer-03" }),
      submitReview(app, executionId, { action: "request_more_information", reviewerId: "synthetic-reviewer-04" }),
    ]);

    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    expect(await approvalCount(executionId)).toBe(1);
    expect((await summaryOf(app, executionId)).status).toBe("completed_with_manual_review");
  });

  it("refuses a decision for an execution that is not waiting for review", async () => {
    const executionId = await runReview(pool, "SYN-0001", "human_review_on_exception");

    const response = await submitReview(app, executionId, { action: "approve", reviewerId: "synthetic-reviewer-05" });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "Execution is not waiting for review" });
    expect(await approvalCount(executionId)).toBe(0);
    expect((await summaryOf(app, executionId)).status).toBe("completed");
  });

  it("refuses a decision, with a retryable error, while the pause is not yet saved in the checkpoint", async () => {
    const snapshot = CaseDetailSchema.parse(await findCase(pool, snapshotOf("SYN-0001").id));
    const executionId = await createExecution(pool, snapshot, "human_approval_required");
    // `waiting_for_review` commits just before `interrupt()` saves its checkpoint; this row is caught in between.
    await pool.query("UPDATE workflow_executions SET status = 'waiting_for_review' WHERE id = $1", [executionId]);

    const response = await submitReview(app, executionId, { action: "approve", reviewerId: "synthetic-reviewer-08" });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "The review pause is still being saved. Try again in a moment." });
    expect(await approvalCount(executionId)).toBe(0);
    expect(await events(executionId)).toEqual([]);
  });

  it("validates the request", async () => {
    const executionId = await runReview(pool, "SYN-0001", "human_approval_required");

    for (const payload of [
      { action: "open_account", reviewerId: "synthetic-reviewer-06" },
      { action: "approve" },
      { action: "approve", reviewerId: "   " },
    ]) {
      expect((await submitReview(app, executionId, payload)).statusCode).toBe(400);
    }
    expect((await app.inject({ method: "POST", url: "/api/executions/not-a-uuid/review", payload: {} })).statusCode).toBe(400);
    expect((await submitReview(app, randomUUID(), { action: "approve", reviewerId: "x" })).statusCode).toBe(404);
    expect(await approvalCount(executionId)).toBe(0);
    expect((await summaryOf(app, executionId)).status).toBe("waiting_for_review");
  });

  it("resumes a paused execution after a restart, from the Postgres checkpoint", async () => {
    // The first process pauses the review, then shuts down completely.
    const firstPool = createTestPool(inject("testSchema"));
    const executionId = await runReview(firstPool, "SYN-0003", "human_approval_required");
    await firstPool.end();

    // A fresh pool, app, workflow, and checkpointer stand in for the restarted process.
    const restartedPool = createTestPool(inject("testSchema"));
    const { agents, calls } = countingAgents();
    const restarted = buildApp(restartedPool, { agents });
    try {
      expect((await summaryOf(restarted, executionId)).status).toBe("waiting_for_review");

      const response = await submitReview(restarted, executionId, {
        action: "request_more_information",
        reviewerId: "synthetic-reviewer-07",
      });

      expect(response.statusCode).toBe(201);
      const summary = await summaryOf(restarted, executionId);
      expect(summary).toMatchObject({
        status: "completed_with_manual_review",
        reviewDecision: { action: "request_more_information", comments: null },
      });
      expect(calls.count).toBe(0);
      expect((await events(executionId)).slice(-3).map((event) => event.event_type)).toEqual([
        "human_review_required",
        "human_decision_recorded",
        "execution_completed",
      ]);
    } finally {
      await restarted.close();
      await restartedPool.end();
    }
  });
});
