import type { AgentRunSummary, ExecutionSummary, Finding, WorkflowEvent } from "@onboarding/contracts";
import { formatDuration, humanize } from "../../lib/format";

/** The three analysis agents, which the workflow runs in parallel. */
export const ANALYSIS_AGENT_IDS = ["document_completeness", "identity_consistency", "risk_indicator"] as const;

export type StepId = "prepare" | (typeof ANALYSIS_AGENT_IDS)[number] | "recommendation" | "policy" | "human_review" | "outcome";

export type StepState = "pending" | "running" | "retrying" | "completed" | "failed" | "waiting" | "skipped";

export interface PipelineStep {
  state: StepState;
  detail: string;
}

export type Pipeline = Record<StepId, PipelineStep>;

export const STEP_LABELS: Record<StepId, string> = {
  prepare: "Prepare snapshot",
  document_completeness: "Document completeness",
  identity_consistency: "Identity consistency",
  risk_indicator: "Risk indicator",
  recommendation: "Recommendation",
  policy: "Policy gate",
  human_review: "Human review",
  outcome: "Outcome",
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ");

/**
 * An agent's step from its attempts, or null if it has none. The latest attempt decides; a failed attempt counts as
 * retrying while the execution is live and its `agent_failed` event says another attempt follows.
 */
function agentStep(runs: AgentRunSummary[], events: WorkflowEvent[], live: boolean, completedDetail: string | null): PipelineStep | null {
  if (runs.length === 0) return null;
  const last = runs.reduce((a, b) => (b.attempt > a.attempt ? b : a));
  const attempts = runs.length > 1 ? plural(runs.length, "attempt") : null;
  if (last.status === "pending" || last.status === "running") {
    return { state: last.attempt > 1 ? "retrying" : "running", detail: `Attempt ${last.attempt}` };
  }
  if (last.status === "completed") {
    return { state: "completed", detail: join(completedDetail, last.durationMs === null ? null : formatDuration(last.durationMs), attempts) };
  }
  const willRetry = events.some((e) => e.type === "agent_failed" && e.payload.agentRunId === last.id && e.payload.willRetry === true);
  if (live && willRetry) return { state: "retrying", detail: `Attempt ${last.attempt} failed` };
  return { state: "failed", detail: join(last.status === "timed_out" ? "Timed out" : (last.error?.code ?? "Failed"), attempts) };
}

/** Each workflow step's state, from the execution record and its events. Reloaded data and new events re-derive it. */
export function derivePipeline(execution: ExecutionSummary, events: WorkflowEvent[], findings: Finding[]): Pipeline {
  const { status, policyEvaluation: policy, reviewDecision: decision, recommendation: accepted } = execution;
  const live = status === "initialising" || status === "running";
  const finished = !live && status !== "waiting_for_review";
  const notRun: PipelineStep = finished ? { state: "skipped", detail: "Not run" } : { state: "pending", detail: "Not started" };
  const runsOf = (agentId: string) => execution.agentRuns.filter((run) => run.agentId === agentId);

  const agents = Object.fromEntries(
    ANALYSIS_AGENT_IDS.map((agentId) => {
      const count = findings.filter((finding) => finding.agentId === agentId).length;
      return [agentId, agentStep(runsOf(agentId), events, live, plural(count, "finding")) ?? notRun];
    }),
  ) as Record<(typeof ANALYSIS_AGENT_IDS)[number], PipelineStep>;
  const agentSteps = Object.values(agents);
  // The workflow skips the recommendation when an analysis agent failed and goes straight to the policy gate.
  const agentFailed =
    agentSteps.some((step) => step.state === "failed") && agentSteps.every((step) => step.state === "completed" || step.state === "failed");

  const recommendation =
    agentStep(runsOf("recommendation"), events, live, accepted && humanize(accepted.outcome)) ??
    (agentFailed && (policy || live) ? { state: "skipped", detail: "An agent failed" } : notRun);

  const policyStep: PipelineStep = policy
    ? { state: "completed", detail: policy.reasonCodes.length ? plural(policy.reasonCodes.length, "reason code") : "No exceptions" }
    : live && ["completed", "failed", "skipped"].includes(recommendation.state)
      ? { state: "running", detail: "Evaluating" }
      : notRun;

  const humanReview: PipelineStep = decision
    ? { state: "completed", detail: humanize(decision.action) }
    : status === "waiting_for_review"
      ? { state: "waiting", detail: "Awaiting a decision" }
      : policy && !policy.requiresHumanReview
        ? { state: "skipped", detail: "Not required" }
        : notRun;

  const outcome: PipelineStep =
    status === "completed"
      ? { state: "completed", detail: policy?.syntheticOutcome ? "Eligible to progress" : "Completed" }
      : status === "completed_with_manual_review"
        ? { state: "completed", detail: "After human review" }
        : status === "cancelled"
          ? { state: "skipped", detail: "Cancelled" }
          : finished
            ? { state: "failed", detail: humanize(status) }
            : { state: "pending", detail: "Not finished" };

  const started = execution.agentRuns.length > 0 || events.some((e) => e.type === "execution_started");
  const prepare: PipelineStep =
    status === "initialising"
      ? { state: "pending", detail: "Starting" }
      : finished && !started
        ? { state: "failed", detail: "Did not start" }
        : { state: "completed", detail: "Snapshot taken" };

  return { prepare, ...agents, recommendation, policy: policyStep, human_review: humanReview, outcome };
}
