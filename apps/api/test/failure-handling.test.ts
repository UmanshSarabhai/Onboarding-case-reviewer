import { CaseDetailSchema, ExecutionSummarySchema, type AgentError, type AgentResult } from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AgentExecutionContext } from "../src/modules/agents/agent";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import {
  DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
  type DocumentCompletenessOutput,
} from "../src/modules/agents/document/document-completeness.schema";
import { createRecommendationAgent } from "../src/modules/agents/recommendation/recommendation.agent";
import { RECOMMENDATION_SCHEMA_VERSION, type RecommendationOutput } from "../src/modules/agents/recommendation/recommendation.schema";
import { riskIndicatorAgent } from "../src/modules/agents/risk/risk-indicator.agent";
import { findCase } from "../src/modules/cases/case.repository";
import { createExecution, findExecution } from "../src/modules/executions/execution.repository";
import type { FailureConfig } from "../src/modules/orchestration/failure-policy";
import { createReviewWorkflow, type ReviewAgents } from "../src/modules/orchestration/review-workflow";
import { LlmProviderError } from "../src/providers/llm/llm-error";
import type { ChatRequest, LlmProvider } from "../src/providers/llm/llm-provider";
import { createTestPool } from "./global-setup";
import { snapshotOf } from "./snapshot";

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(inject("testSchema"));
});

afterAll(async () => {
  await pool.end();
});

async function startExecution(reference: string) {
  const snapshot = CaseDetailSchema.parse(await findCase(pool, snapshotOf(reference).id));
  return createExecution(pool, snapshot, "human_review_on_exception");
}

/** Never really waits: records each backoff delay instead. With `random` fixed, delays are 750 ms, 1500 ms, … */
function fastConfig(overrides: Partial<FailureConfig> = {}) {
  const delays: number[] = [];
  const config: Partial<FailureConfig> = {
    sleep: async (ms) => {
      delays.push(ms);
    },
    random: () => 0.5,
    ...overrides,
  };
  return { config, delays };
}

async function summaryOf(executionId: string) {
  return ExecutionSummarySchema.parse(await findExecution(pool, executionId));
}

async function attemptsOf(executionId: string, agentId: string) {
  return (await summaryOf(executionId)).agentRuns
    .filter((run) => run.agentId === agentId)
    .sort((a, b) => a.attempt - b.attempt);
}

async function events(executionId: string) {
  const { rows } = await pool.query(
    "SELECT event_type, agent_id, payload FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
    [executionId],
  );
  return rows as { event_type: string; agent_id: string | null; payload: Record<string, unknown> }[];
}

async function decisionCount(executionId: string) {
  const { rows } = await pool.query("SELECT count(*)::int AS count FROM decisions WHERE execution_id = $1", [executionId]);
  return rows[0].count as number;
}

const failure = (code: string, extra: Partial<AgentError> = {}): AgentError => ({ code, message: `Synthetic ${code}`, retryable: true, ...extra });

type Step = "ok" | "hang" | AgentError;

/** A Document Completeness Agent that follows a script per call (the last step repeats); "hang" ignores its signal. */
function scriptedDocumentAgent(steps: Step[]) {
  const contexts: AgentExecutionContext[] = [];
  const agent: ReviewAgents["documentCompleteness"] = {
    ...documentCompletenessAgent,
    run: (input, context) => {
      contexts.push(context);
      const step = steps[Math.min(contexts.length - 1, steps.length - 1)]!;
      if (step === "ok") return documentCompletenessAgent.run(input, context);
      if (step === "hang") return new Promise(() => {});
      return Promise.resolve({
        agentId: documentCompletenessAgent.id,
        executionId: context.executionId,
        status: "failed",
        error: step,
        durationMs: 0,
        promptVersion: "n/a",
        schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
      } satisfies AgentResult<DocumentCompletenessOutput>);
    },
  };
  return { agent, contexts };
}

const APPROVE = JSON.stringify({ outcome: "approve", rationale: "No findings.", unresolvedIssues: [], citedFindingIds: [] });

/** A model that follows a script per call (the last reply repeats); "hang" waits until its signal aborts. */
function scriptedProvider(replies: (string | "hang" | LlmProviderError)[]) {
  const calls: { request: ChatRequest; signal: AbortSignal }[] = [];
  const provider: LlmProvider = {
    complete(request, signal) {
      calls.push({ request, signal });
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
      if (reply === "hang") {
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      if (reply instanceof LlmProviderError) return Promise.reject(reply);
      return Promise.resolve({ content: reply, model: "mock-model" });
    },
  };
  return { recommendation: createRecommendationAgent(provider), calls };
}

// Each test reviews its own execution, and timeouts are measured on agent calls rather than database time, so
// these tests can share the pool concurrently. The wall-clock deadline test below runs on its own.
describe.concurrent("analysis agent failures", () => {
  it("retries a transient failure after a backoff, keeping the failed attempt as its own record", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent, contexts } = scriptedDocumentAgent([failure("PROVIDER_UNAVAILABLE"), "ok"]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { documentCompleteness: agent }, config).run(executionId);

    expect((await summaryOf(executionId)).status).toBe("completed");
    expect(delays).toEqual([750]);
    expect(contexts.map((context) => context.attempt)).toEqual([1, 2]);
    const [first, second] = await attemptsOf(executionId, "document_completeness");
    expect(first).toMatchObject({ attempt: 1, status: "failed", error: { code: "PROVIDER_UNAVAILABLE", retryable: true } });
    expect(first!.durationMs).not.toBeNull();
    expect(second).toMatchObject({ attempt: 2, status: "completed", error: null });

    const documentEvents = (await events(executionId)).filter((event) => event.agent_id === "document_completeness");
    expect(documentEvents.map((event) => event.event_type)).toEqual(["agent_started", "agent_failed", "agent_retry_started", "agent_completed"]);
    expect(documentEvents[1]!.payload).toMatchObject({ agentRunId: first!.id, willRetry: true, error: { code: "PROVIDER_UNAVAILABLE" } });
    expect(documentEvents[2]!.payload).toEqual({
      agentRunId: second!.id,
      attempt: 2,
      retryOf: first!.id,
      previousErrorCode: "PROVIDER_UNAVAILABLE",
      delayMs: 750,
    });
  });

  it("honours a rate limit's Retry-After before retrying", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent } = scriptedDocumentAgent([failure("RATE_LIMITED", { retryAfterMs: 2_000 }), "ok"]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { documentCompleteness: agent }, config).run(executionId);

    expect(delays).toEqual([2_000]);
    expect((await attemptsOf(executionId, "document_completeness")).map((run) => [run.status, run.error?.retryAfterMs])).toEqual([
      ["failed", 2_000],
      ["completed", undefined],
    ]);
    expect((await summaryOf(executionId)).status).toBe("completed");
  });

  it("aborts each timed-out attempt and, after retries, sends the case to review without a recommendation", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent, contexts } = scriptedDocumentAgent(["hang"]);
    const { recommendation, calls } = scriptedProvider([APPROVE]);
    const { config, delays } = fastConfig({ defaultAgentPolicy: { timeoutMs: 100, maxAttempts: 2, retryOnTimeout: true } });

    await createReviewWorkflow(pool, { documentCompleteness: agent, recommendation }, config).run(executionId);

    expect(contexts.map((context) => context.signal.aborted)).toEqual([true, true]);
    expect(delays).toEqual([750]);
    expect((await attemptsOf(executionId, "document_completeness")).map((run) => [run.status, run.error?.code, run.error?.retryable])).toEqual([
      ["timed_out", "TIMEOUT", true],
      ["timed_out", "TIMEOUT", true],
    ]);
    // A failed mandatory agent never reaches the Recommendation Agent, so no approve or reject is proposed.
    expect(calls).toHaveLength(0);
    expect(await decisionCount(executionId)).toBe(0);
    const summary = await summaryOf(executionId);
    expect(summary.status).toBe("waiting_for_review");
    expect(summary.policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
    const lastFailure = (await events(executionId)).filter((event) => event.event_type === "agent_failed").at(-1);
    expect(lastFailure?.payload).toMatchObject({ status: "timed_out", willRetry: false });
  });

  it("stops after the maximum attempts when a transient failure persists", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent, contexts } = scriptedDocumentAgent([failure("PROVIDER_UNAVAILABLE")]);
    const { recommendation, calls } = scriptedProvider([APPROVE]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { documentCompleteness: agent, recommendation }, config).run(executionId);

    expect(contexts).toHaveLength(3);
    expect(delays).toEqual([750, 1_500]);
    expect((await attemptsOf(executionId, "document_completeness")).map((run) => run.attempt)).toEqual([1, 2, 3]);
    expect(calls).toHaveLength(0);
    expect((await summaryOf(executionId)).policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
  });

  it("does not retry invalid input", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent, contexts } = scriptedDocumentAgent([failure("INVALID_INPUT", { retryable: false })]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { documentCompleteness: agent }, config).run(executionId);

    expect(contexts).toHaveLength(1);
    expect(delays).toEqual([]);
    expect(await attemptsOf(executionId, "document_completeness")).toEqual([
      expect.objectContaining({ status: "failed", error: expect.objectContaining({ code: "INVALID_INPUT", retryable: false }) }),
    ]);
    expect((await summaryOf(executionId)).policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
  });
});

describe.concurrent("Recommendation Agent failures", () => {
  it("retries after a 429 for at least the provider's Retry-After, and the later attempt's recommendation is recorded", async () => {
    const executionId = await startExecution("SYN-0001");
    const { recommendation, calls } = scriptedProvider([new LlmProviderError("RATE_LIMITED", "LLM request failed with HTTP 429", 1_500), APPROVE]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { recommendation }, config).run(executionId);

    expect(calls).toHaveLength(2);
    expect(delays).toEqual([1_500]);
    const [first, second] = await attemptsOf(executionId, "recommendation");
    expect(first).toMatchObject({ status: "failed", error: { code: "RATE_LIMITED", retryable: true, retryAfterMs: 1_500 } });
    expect(second).toMatchObject({ status: "completed", model: "mock-model" });
    const summary = await summaryOf(executionId);
    expect(summary.recommendation).toMatchObject({ agentRunId: second!.id, outcome: "approve" });
    expect(summary.status).toBe("completed");
  });

  it("aborts a model call that times out and, after retries, leaves the execution waiting for review with the reason", async () => {
    const executionId = await startExecution("SYN-0001");
    const { recommendation, calls } = scriptedProvider(["hang"]);
    const { config } = fastConfig({ agentPolicies: { recommendation: { timeoutMs: 100, maxAttempts: 2 } } });

    await createReviewWorkflow(pool, { recommendation }, config).run(executionId);

    expect(calls.map((call) => call.signal.aborted)).toEqual([true, true]);
    expect((await attemptsOf(executionId, "recommendation")).map((run) => [run.status, run.error?.code])).toEqual([
      ["timed_out", "TIMEOUT"],
      ["timed_out", "TIMEOUT"],
    ]);
    const summary = await summaryOf(executionId);
    expect(summary).toMatchObject({ status: "waiting_for_review", recommendation: null, failure: null });
    expect(summary.policyEvaluation).toMatchObject({ decisionId: null, requiresHumanReview: true, reasonCodes: ["REQUIRED_AGENT_FAILED"] });
    expect((await events(executionId)).slice(-6).map((event) => event.event_type)).toEqual([
      "recommendation_started",
      "agent_failed",
      "agent_retry_started",
      "agent_failed",
      "policy_evaluated",
      "human_review_required",
    ]);
  });

  it("stops after the maximum attempts when the provider stays unavailable", async () => {
    const executionId = await startExecution("SYN-0001");
    const { recommendation, calls } = scriptedProvider([new LlmProviderError("PROVIDER_UNAVAILABLE", "LLM request failed with HTTP 503")]);
    const { config, delays } = fastConfig({ agentPolicies: { recommendation: { maxAttempts: 3 } } });

    await createReviewWorkflow(pool, { recommendation }, config).run(executionId);

    expect(calls).toHaveLength(3);
    expect(delays).toEqual([750, 1_500]);
    expect(await decisionCount(executionId)).toBe(0);
    const summary = await summaryOf(executionId);
    expect(summary.status).toBe("waiting_for_review");
    expect(summary.policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
  });

  it("repairs a malformed reply once, telling the model why it was rejected", async () => {
    const executionId = await startExecution("SYN-0001");
    const { recommendation, calls } = scriptedProvider(["I recommend approval.", APPROVE]);
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { recommendation }, config).run(executionId);

    expect(delays).toEqual([]);
    expect(calls[0]!.request.user).not.toContain("previous reply");
    expect(calls[1]!.request.user).toContain("Your previous reply was not one JSON object in the required shape.");
    const [first, second] = await attemptsOf(executionId, "recommendation");
    expect(first?.error?.code).toBe("INVALID_OUTPUT");
    expect((await summaryOf(executionId)).recommendation).toMatchObject({ agentRunId: second!.id, outcome: "approve" });
  });

  it("does not retry invalid input", async () => {
    const executionId = await startExecution("SYN-0001");
    let calls = 0;
    const recommendation: ReviewAgents["recommendation"] = {
      id: "recommendation",
      version: "test",
      promptVersion: "test",
      run: async (_input, context) => {
        calls++;
        return {
          agentId: "recommendation",
          executionId: context.executionId,
          status: "failed",
          error: failure("INVALID_INPUT", { retryable: false }),
          durationMs: 0,
          promptVersion: "test",
          schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
        } satisfies AgentResult<RecommendationOutput>;
      },
    };

    await createReviewWorkflow(pool, { recommendation }, fastConfig().config).run(executionId);

    expect(calls).toBe(1);
    expect((await attemptsOf(executionId, "recommendation")).map((run) => run.error?.code)).toEqual(["INVALID_INPUT"]);
    expect((await summaryOf(executionId)).policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
  });
});

describe("workflow deadline", () => {
  it("ends an overrunning execution as failed with the deadline as its reason, even if an agent ignores its signal", async () => {
    const executionId = await startExecution("SYN-0001");
    const { agent, contexts } = scriptedDocumentAgent(["hang"]);
    const { config } = fastConfig({ workflowDeadlineMs: 3_000 });

    const started = performance.now();
    await createReviewWorkflow(pool, { documentCompleteness: agent }, config).run(executionId);
    expect(performance.now() - started).toBeLessThan(15_000);

    expect(contexts).toHaveLength(1);
    const summary = await summaryOf(executionId);
    expect(summary).toMatchObject({
      status: "failed",
      failure: { reason: "WORKFLOW_DEADLINE_EXCEEDED", message: "The review did not finish within 3000 ms" },
      recommendation: null,
      policyEvaluation: null,
    });
    expect(summary.completedAt).not.toBeNull();
    expect(await attemptsOf(executionId, "document_completeness")).toEqual([
      expect.objectContaining({ status: "failed", error: expect.objectContaining({ code: "WORKFLOW_DEADLINE_EXCEEDED", retryable: false }) }),
    ]);
    const types = (await events(executionId)).map((event) => event.event_type);
    expect(types.at(-1)).toBe("execution_failed");
    expect(types).not.toContain("findings_aggregated");
  });
});

describe("re-running a node (ADR 0002)", () => {
  it("continues from the next attempt number and never re-invokes an agent whose failure is not retryable", async () => {
    const executionId = await startExecution("SYN-0001");
    // Attempts left by an earlier run of the graph, for example before a restart.
    const insertAttempt = async (agentId: string, error: AgentError) => {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO agent_runs (execution_id, agent_id, attempt, status, agent_version, prompt_version, schema_version,
                                 input_snapshot, error, duration_ms, completed_at)
         VALUES ($1, $2, 1, 'failed', '1.0.0', 'n/a', 'earlier', '{}', $3, 5, now())
         RETURNING id`,
        [executionId, agentId, error],
      );
      return rows[0]!.id;
    };
    const earlierDocumentAttempt = await insertAttempt("document_completeness", failure("PROVIDER_UNAVAILABLE"));
    await insertAttempt("risk_indicator", failure("INVALID_INPUT", { retryable: false }));
    const { agent, contexts } = scriptedDocumentAgent(["ok"]);
    let riskCalls = 0;
    const riskIndicator: ReviewAgents["riskIndicator"] = {
      ...riskIndicatorAgent,
      run: (input, context) => {
        riskCalls++;
        return riskIndicatorAgent.run(input, context);
      },
    };
    const { config, delays } = fastConfig();

    await createReviewWorkflow(pool, { documentCompleteness: agent, riskIndicator }, config).run(executionId);

    expect(contexts.map((context) => context.attempt)).toEqual([2]);
    expect(delays).toEqual([750]);
    expect((await attemptsOf(executionId, "document_completeness")).map((run) => [run.id, run.attempt, run.status, run.error?.code])).toEqual([
      [earlierDocumentAttempt, 1, "failed", "PROVIDER_UNAVAILABLE"],
      [expect.any(String), 2, "completed", undefined],
    ]);
    const retried = (await events(executionId)).find((event) => event.event_type === "agent_retry_started");
    expect(retried?.payload).toMatchObject({ retryOf: earlierDocumentAttempt, attempt: 2 });

    expect(riskCalls).toBe(0);
    expect(await attemptsOf(executionId, "risk_indicator")).toHaveLength(1);
    expect((await summaryOf(executionId)).policyEvaluation?.reasonCodes).toEqual(["REQUIRED_AGENT_FAILED"]);
  });
});
