import type { AgentRunSummary, ExecutionSummary, Finding, PolicyRecord, WorkflowEvent } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { derivePipeline, type Pipeline, type StepState } from "./pipeline";

const AT = "2027-01-01T09:00:00.000Z";

function run(agentId: string, attempt: number, status: AgentRunSummary["status"], error: AgentRunSummary["error"] = null): AgentRunSummary {
  return {
    id: `${agentId}-${attempt}`,
    agentId,
    attempt,
    status,
    agentVersion: "v1",
    promptVersion: "p1",
    schemaVersion: "s1",
    model: null,
    durationMs: status === "running" ? null : 120,
    tokenUsage: null,
    error,
    startedAt: AT,
    completedAt: status === "running" ? null : AT,
  };
}

const completedAgents = () => ["document_completeness", "identity_consistency", "risk_indicator"].map((id) => run(id, 1, "completed"));

function execution(overrides: Partial<ExecutionSummary>): ExecutionSummary {
  return {
    id: "execution",
    caseId: "case",
    caseReference: "SYN-0001",
    autonomyMode: "human_review_on_exception",
    status: "running",
    startedAt: AT,
    completedAt: null,
    failure: null,
    metrics: { latencyMs: null, retryCount: 0, tokenUsage: null },
    agentRuns: [],
    recommendation: null,
    policyEvaluation: null,
    reviewDecision: null,
    ...overrides,
  };
}

function policy(requiresHumanReview: boolean, reasonCodes: PolicyRecord["reasonCodes"] = []): PolicyRecord {
  return {
    id: "policy",
    decisionId: null,
    requiresHumanReview,
    reasonCodes,
    policyVersion: "policy.v1",
    evaluatedAt: AT,
    syntheticOutcome: requiresHumanReview ? null : "eligible_for_automatic_progression",
  };
}

function event(sequenceNumber: number, type: WorkflowEvent["type"], payload: WorkflowEvent["payload"] = {}): WorkflowEvent {
  return { id: `event-${sequenceNumber}`, executionId: "execution", sequenceNumber, type, timestamp: AT, payload };
}

const states = (pipeline: Pipeline) => Object.fromEntries(Object.entries(pipeline).map(([id, step]) => [id, step.state]));

describe("derivePipeline", () => {
  it("shows every step pending before the workflow starts", () => {
    const pipeline = derivePipeline(execution({ status: "initialising" }), [], []);
    expect(Object.values(pipeline).every((step) => step.state === "pending")).toBe(true);
  });

  it("shows agents running and later steps pending while agents work", () => {
    const pipeline = derivePipeline(
      execution({ agentRuns: [run("document_completeness", 1, "running"), run("identity_consistency", 1, "completed")] }),
      [event(1, "execution_started")],
      [],
    );
    expect(states(pipeline)).toMatchObject({
      prepare: "completed",
      document_completeness: "running",
      identity_consistency: "completed",
      risk_indicator: "pending",
      recommendation: "pending",
      policy: "pending",
      human_review: "pending",
      outcome: "pending",
    });
  });

  it("completes the clean path and skips a human review that is not required", () => {
    const findings = [{ agentId: "risk_indicator" }] as Finding[];
    const pipeline = derivePipeline(
      execution({
        status: "completed",
        completedAt: AT,
        agentRuns: [...completedAgents(), run("recommendation", 1, "completed")],
        recommendation: { outcome: "approve" } as ExecutionSummary["recommendation"],
        policyEvaluation: policy(false),
      }),
      [event(1, "execution_started")],
      findings,
    );
    const expected: Record<string, StepState> = {
      prepare: "completed",
      document_completeness: "completed",
      identity_consistency: "completed",
      risk_indicator: "completed",
      recommendation: "completed",
      policy: "completed",
      human_review: "skipped",
      outcome: "completed",
    };
    expect(states(pipeline)).toEqual(expected);
    expect(pipeline.risk_indicator.detail).toBe("1 finding · 120 ms");
    expect(pipeline.recommendation.detail).toBe("Approve · 120 ms");
    expect(pipeline.human_review.detail).toBe("Not required");
  });

  it("shows an agent as retrying between attempts and while a later attempt runs", () => {
    const timeout = { code: "TIMEOUT", message: "No result", retryable: true };
    const failed = run("identity_consistency", 1, "timed_out", timeout);
    const betweenAttempts = derivePipeline(execution({ agentRuns: [failed] }), [
      event(1, "agent_failed", { agentRunId: failed.id, willRetry: true }),
    ], []);
    expect(betweenAttempts.identity_consistency).toEqual({ state: "retrying", detail: "Attempt 1 failed" });

    const retrying = derivePipeline(execution({ agentRuns: [failed, run("identity_consistency", 2, "running")] }), [], []);
    expect(retrying.identity_consistency).toEqual({ state: "retrying", detail: "Attempt 2" });
  });

  it("fails an agent that ran out of attempts, skips the recommendation and moves to the policy gate", () => {
    const error = { code: "AGENT_EXCEPTION", message: "Agent threw", retryable: false };
    const failed = run("identity_consistency", 1, "failed", error);
    const pipeline = derivePipeline(
      execution({ agentRuns: [run("document_completeness", 1, "completed"), failed, run("risk_indicator", 1, "completed")] }),
      [event(1, "agent_failed", { agentRunId: failed.id, willRetry: false })],
      [],
    );
    expect(pipeline.identity_consistency).toEqual({ state: "failed", detail: "AGENT_EXCEPTION" });
    expect(pipeline.recommendation.state).toBe("skipped");
    expect(pipeline.policy.state).toBe("running");
  });

  it("waits on human review when the policy requires a person", () => {
    const pipeline = derivePipeline(
      execution({
        status: "waiting_for_review",
        agentRuns: [...completedAgents(), run("recommendation", 1, "completed")],
        recommendation: { outcome: "manual_review" } as ExecutionSummary["recommendation"],
        policyEvaluation: policy(true, ["HIGH_RISK_INDICATOR", "RECOMMENDATION_NOT_APPROVE"]),
      }),
      [],
      [],
    );
    expect(pipeline.policy).toEqual({ state: "completed", detail: "2 reason codes" });
    expect(pipeline.human_review).toEqual({ state: "waiting", detail: "Awaiting a decision" });
    expect(pipeline.outcome.state).toBe("pending");
  });

  it("marks an interrupted execution's unfinished work failed and the rest not run", () => {
    const interrupted = { code: "INTERRUPTED_BY_RESTART", message: "The API restarted", retryable: true };
    const pipeline = derivePipeline(
      execution({
        status: "interrupted",
        completedAt: AT,
        failure: { reason: "INTERRUPTED_BY_RESTART", message: "The API restarted while this review was running" },
        agentRuns: [run("document_completeness", 1, "completed"), run("identity_consistency", 1, "failed", interrupted)],
      }),
      [event(1, "execution_started")],
      [],
    );
    expect(states(pipeline)).toMatchObject({
      prepare: "completed",
      document_completeness: "completed",
      identity_consistency: "failed",
      risk_indicator: "skipped",
      recommendation: "skipped",
      policy: "skipped",
      human_review: "skipped",
      outcome: "failed",
    });
    expect(pipeline.outcome.detail).toBe("Interrupted");
  });
});
