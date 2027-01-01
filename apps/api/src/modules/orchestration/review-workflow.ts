import { Annotation, Command, END, interrupt, START, StateGraph } from "@langchain/langgraph";
import type { ReviewAction, WorkflowStatus } from "@onboarding/contracts";
import type pg from "pg";
import { createCheckpointer } from "../../persistence/checkpointer";
import type { Agent } from "../agents/agent";
import { documentCompletenessAgent } from "../agents/document/document-completeness.agent";
import { buildDocumentCompletenessInput } from "../agents/document/document-completeness.input";
import {
  DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
  DocumentCompletenessOutputSchema,
  type DocumentCompletenessInput,
  type DocumentCompletenessOutput,
} from "../agents/document/document-completeness.schema";
import { identityConsistencyAgent } from "../agents/identity/identity-consistency.agent";
import { buildIdentityConsistencyInput } from "../agents/identity/identity-consistency.input";
import {
  IDENTITY_CONSISTENCY_SCHEMA_VERSION,
  IdentityConsistencyOutputSchema,
  type IdentityConsistencyInput,
  type IdentityConsistencyOutput,
} from "../agents/identity/identity-consistency.schema";
import { createDefaultRecommendationAgent } from "../agents/recommendation/recommendation.agent";
import type { RecommendationInput, RecommendationOutput } from "../agents/recommendation/recommendation.schema";
import { riskIndicatorAgent } from "../agents/risk/risk-indicator.agent";
import { buildRiskIndicatorInput } from "../agents/risk/risk-indicator.input";
import {
  RISK_INDICATOR_SCHEMA_VERSION,
  RiskIndicatorOutputSchema,
  type RiskIndicatorInput,
  type RiskIndicatorOutput,
} from "../agents/risk/risk-indicator.schema";
import {
  finishExecution,
  loadExecutionForRun,
  markExecutionRunning,
  markWaitingForReview,
  recordAggregation,
} from "../executions/execution.repository";
import type { AttemptRuntime } from "./agent-attempts";
import { runAgentStep, type AgentRunRef } from "./agent-step";
import { DEFAULT_FAILURE_CONFIG, type FailureConfig } from "./failure-policy";
import { runPolicyGate, type PolicyRef } from "./policy-step";
import { runRecommendationStep } from "./recommendation-step";

export interface ReviewAgents {
  documentCompleteness: Agent<DocumentCompletenessInput, DocumentCompletenessOutput>;
  identityConsistency: Agent<IdentityConsistencyInput, IdentityConsistencyOutput>;
  riskIndicator: Agent<RiskIndicatorInput, RiskIndicatorOutput>;
  recommendation: Agent<RecommendationInput, RecommendationOutput>;
}

/** The resume value: the human decision, already committed to `approval_events` before the graph resumes. */
export interface ReviewRef {
  approvalEventId: string;
  action: ReviewAction;
}

const defaultAgents: Omit<ReviewAgents, "recommendation"> = {
  documentCompleteness: documentCompletenessAgent,
  identityConsistency: identityConsistencyAgent,
  riskIndicator: riskIndicatorAgent,
};

/**
 * Checkpointed state holds IDs and statuses only; outputs and findings live in Postgres (ADR 0002).
 * Each parallel agent node writes only its own key, so branches never replace each other's updates.
 */
const ReviewState = Annotation.Root({
  executionId: Annotation<string>(),
  documentCompleteness: Annotation<AgentRunRef | undefined>(),
  identityConsistency: Annotation<AgentRunRef | undefined>(),
  riskIndicator: Annotation<AgentRunRef | undefined>(),
  failedAgentIds: Annotation<string[] | undefined>(),
  recommendation: Annotation<AgentRunRef | undefined>(),
  policy: Annotation<PolicyRef | undefined>(),
  review: Annotation<ReviewRef | undefined>(),
  status: Annotation<WorkflowStatus | undefined>(),
});

/**
 * Every node first checks the workflow deadline, so an overrunning run stops at the next node boundary. Agent
 * attempts in flight abort on the same signal, so a node never waits past the deadline for an agent.
 */
function buildReviewGraph(pool: pg.Pool, agents: ReviewAgents, runtime: AttemptRuntime) {
  const { deadline } = runtime;
  return new StateGraph(ReviewState)
    .addNode("prepare", async ({ executionId }) => {
      deadline.throwIfAborted();
      await markExecutionRunning(pool, executionId);
      return { status: "running" as const };
    })
    .addNode("document_completeness", async ({ executionId }) => {
      deadline.throwIfAborted();
      const execution = await loadExecutionForRun(pool, executionId);
      const referenceDate = execution.startedAt.toISOString().slice(0, 10);
      const ref = await runAgentStep({
        pool,
        execution,
        agent: agents.documentCompleteness,
        input: buildDocumentCompletenessInput(execution.caseSnapshot, referenceDate),
        outputSchema: DocumentCompletenessOutputSchema,
        schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
        runtime,
      });
      return { documentCompleteness: ref };
    })
    .addNode("identity_consistency", async ({ executionId }) => {
      deadline.throwIfAborted();
      const execution = await loadExecutionForRun(pool, executionId);
      const ref = await runAgentStep({
        pool,
        execution,
        agent: agents.identityConsistency,
        input: buildIdentityConsistencyInput(execution.caseSnapshot),
        outputSchema: IdentityConsistencyOutputSchema,
        schemaVersion: IDENTITY_CONSISTENCY_SCHEMA_VERSION,
        runtime,
      });
      return { identityConsistency: ref };
    })
    .addNode("risk_indicator", async ({ executionId }) => {
      deadline.throwIfAborted();
      const execution = await loadExecutionForRun(pool, executionId);
      const ref = await runAgentStep({
        pool,
        execution,
        agent: agents.riskIndicator,
        input: buildRiskIndicatorInput(execution.caseSnapshot),
        outputSchema: RiskIndicatorOutputSchema,
        schemaVersion: RISK_INDICATOR_SCHEMA_VERSION,
        runtime,
      });
      return { riskIndicator: ref };
    })
    .addNode("aggregate", async ({ executionId, documentCompleteness, identityConsistency, riskIndicator }) => {
      deadline.throwIfAborted();
      // The join edge below runs this node once, after all three agent nodes have returned a terminal ref.
      const results = [
        { agentId: agents.documentCompleteness.id, ref: documentCompleteness! },
        { agentId: agents.identityConsistency.id, ref: identityConsistency! },
        { agentId: agents.riskIndicator.id, ref: riskIndicator! },
      ];
      await recordAggregation(
        pool,
        executionId,
        results.map(({ agentId, ref }) => ({ agentId, agentRunId: ref.agentRunId, status: ref.status })),
      );
      return { failedAgentIds: results.filter(({ ref }) => ref.status !== "completed").map(({ agentId }) => agentId) };
    })
    .addNode("recommend", async ({ executionId }) => {
      deadline.throwIfAborted();
      const execution = await loadExecutionForRun(pool, executionId);
      return { recommendation: await runRecommendationStep({ pool, execution, agent: agents.recommendation, runtime }) };
    })
    .addNode("policy_gate", async ({ executionId }) => {
      deadline.throwIfAborted();
      return { policy: await runPolicyGate(pool, executionId) };
    })
    .addNode("human_review", async ({ executionId, policy }) => {
      deadline.throwIfAborted();
      // On resume LangGraph runs this node again from the top; the status guard makes this a no-op the second time.
      await markWaitingForReview(pool, executionId, policy!.reasonCodes);
      return { review: interrupt<{ reasonCodes: PolicyRef["reasonCodes"] }, ReviewRef>({ reasonCodes: policy!.reasonCodes }) };
    })
    .addNode("finalise", async ({ executionId, review }) => {
      deadline.throwIfAborted();
      // The recorded review outcome is synthetic: no account is opened or refused and no banking system is called.
      if (review) {
        await finishExecution(pool, executionId, "completed_with_manual_review", {
          reviewAction: review.action,
          approvalEventId: review.approvalEventId,
        });
        return { status: "completed_with_manual_review" as const };
      }
      await finishExecution(pool, executionId, "completed", { syntheticOutcome: "eligible_for_automatic_progression" });
      return { status: "completed" as const };
    })
    .addEdge(START, "prepare")
    .addEdge("prepare", "document_completeness")
    .addEdge("prepare", "identity_consistency")
    .addEdge("prepare", "risk_indicator")
    .addEdge(["document_completeness", "identity_consistency", "risk_indicator"], "aggregate")
    // The Recommendation Agent runs only when all three mandatory analysis agents produced a valid result;
    // otherwise the policy gate sees the failed agent and requires a person.
    .addConditionalEdges("aggregate", ({ failedAgentIds }) => (failedAgentIds?.length === 0 ? "recommend" : "policy_gate"), [
      "recommend",
      "policy_gate",
    ])
    .addEdge("recommend", "policy_gate")
    // Every policy exception, including a failed required agent, pauses for a person rather than ending `blocked`.
    // A Recommendation Agent that exhausted its retries is such a failure: no decision exists, and the gate records
    // `REQUIRED_AGENT_FAILED`, so the execution waits for review with the failed attempts on record.
    .addConditionalEdges("policy_gate", ({ policy }) => (policy!.requiresHumanReview ? "human_review" : "finalise"), [
      "human_review",
      "finalise",
    ])
    .addEdge("human_review", "finalise")
    .addEdge("finalise", END);
}

/** Runs review graphs in-process. Independent of HTTP: callers only hand over an execution ID. */
export function createReviewWorkflow(pool: pg.Pool, agents: Partial<ReviewAgents> = {}, failureConfig: Partial<FailureConfig> = {}) {
  const reviewAgents: ReviewAgents = {
    ...defaultAgents,
    ...agents,
    recommendation: agents.recommendation ?? createDefaultRecommendationAgent(),
  };
  const config: FailureConfig = { ...DEFAULT_FAILURE_CONFIG, ...failureConfig };
  const active = new Set<string>();

  async function compile(deadline: AbortSignal) {
    return buildReviewGraph(pool, reviewAgents, { config, deadline }).compile({ checkpointer: await createCheckpointer(pool) });
  }

  /**
   * Never rejects: an unexpected error fails the execution instead. A `run` has the workflow deadline; a `resume`
   * does not, because the time spent waiting for a person is not workflow time and only `finalise` is left.
   */
  async function invoke(executionId: string, resume?: ReviewRef): Promise<void> {
    const deadline = new AbortController();
    const timer = resume
      ? undefined
      : setTimeout(() => deadline.abort(new Error("Workflow deadline exceeded")), config.workflowDeadlineMs);
    active.add(executionId);
    try {
      const graph = await compile(deadline.signal);
      await graph.invoke(resume ? new Command({ resume }) : { executionId }, { configurable: { thread_id: executionId } });
    } catch (error) {
      const payload = deadline.signal.aborted
        ? { reason: "WORKFLOW_DEADLINE_EXCEEDED", message: `The review did not finish within ${config.workflowDeadlineMs} ms` }
        : { reason: "WORKFLOW_ERROR", message: (error as Error).message };
      console.error(`Review workflow ${executionId} ended with ${payload.reason}:`, payload.message);
      await finishExecution(pool, executionId, "failed", payload).catch((finishError: Error) => {
        console.error(`Could not mark execution ${executionId} failed:`, finishError.message);
      });
    } finally {
      clearTimeout(timer);
      active.delete(executionId);
    }
  }
  return {
    /** Runs the graph until it ends or pauses for human review. */
    run: (executionId: string) => invoke(executionId),
    /** Resumes a graph paused for human review from its Postgres checkpoint, with the recorded decision. */
    resume: (executionId: string, review: ReviewRef) => invoke(executionId, review),
    /**
     * Whether the pause is saved: the checkpoint holds the pending interrupt. `waiting_for_review` commits just before
     * `interrupt()` writes it, so for a moment the status says waiting while there is nothing to resume yet.
     */
    isPausedForReview: async (executionId: string) => {
      const state = await (await compile(new AbortController().signal)).getState({ configurable: { thread_id: executionId } });
      return state.tasks.some((task) => task.interrupts.length > 0);
    },
    /** Executions this process is running or resuming right now. Startup recovery must leave them alone. */
    activeExecutionIds: () => [...active],
  };
}

export type ReviewWorkflow = ReturnType<typeof createReviewWorkflow>;
