import type { AgentRunSummary, ExecutionSummary, Finding, TokenUsage } from "@onboarding/contracts";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Callout } from "../../components/ui/Callout";
import { Drawer } from "../../components/ui/Drawer";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime, formatDuration, humanize } from "../../lib/format";
import { Detail, Details } from "./Details";
import { FailureCallout } from "./ExecutionHeader";
import { FindingItem } from "./FindingsCard";
import { ANALYSIS_AGENT_IDS, type Pipeline, STEP_LABELS, type StepId } from "./pipeline";
import { STEP_STATES } from "./PipelineDiagram";
import { PolicyDetails } from "./PolicyCard";
import { NO_RECOMMENDATION, RecommendationDetails } from "./RecommendationCard";
import { ReviewPanel } from "./ReviewPanel";
import { AUTONOMY_MODE_LABELS } from "./StartReview";

const tokens = (usage: TokenUsage | null) =>
  usage ? `${usage.totalTokens} (${usage.promptTokens} prompt + ${usage.completionTokens} completion)` : "—";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{title}</h3>
      {children}
    </section>
  );
}

function Attempts({ runs }: { runs: AgentRunSummary[] }) {
  if (runs.length === 0) return <p className="text-sm text-slate-500">No attempts yet.</p>;
  return (
    <>
      <p className="text-sm text-slate-500">Each attempt is kept as its own record; a retry never overwrites a failed attempt.</p>
      <ol className="space-y-3">
        {runs.map((run) => (
          <li key={run.id} className="rounded-lg border border-slate-200 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-900">Attempt {run.attempt}</p>
              <StatusBadge status={run.status} />
            </div>
            <Details className="mt-3">
              <Detail label="Duration">{run.durationMs === null ? "—" : formatDuration(run.durationMs)}</Detail>
              <Detail label="Tokens">{tokens(run.tokenUsage)}</Detail>
              <Detail label="Versions (agent / prompt / schema)" wide>
                <span className="font-mono text-xs">
                  {run.agentVersion} / {run.promptVersion} / {run.schemaVersion}
                </span>
              </Detail>
              {run.model && <Detail label="Model">{run.model}</Detail>}
              <Detail label="Started">{formatDateTime(run.startedAt)}</Detail>
            </Details>
            {run.error && (
              <Callout tone="error" title={run.error.code} className="mt-3">
                {run.error.message} ({run.error.retryable ? "retryable" : "not retryable"}
                {run.error.retryAfterMs === undefined ? "" : `, provider asked to wait ${run.error.retryAfterMs} ms`})
              </Callout>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

function StepDetails({
  step,
  execution,
  findings,
  pipeline,
  onCite,
  onRecorded,
}: {
  step: StepId;
  execution: ExecutionSummary;
  findings: Finding[];
  pipeline: Pipeline;
  onCite: (findingId: string) => void;
  onRecorded: () => void;
}) {
  const runsOf = (agentId: string) => execution.agentRuns.filter((run) => run.agentId === agentId).sort((a, b) => a.attempt - b.attempt);
  const { policyEvaluation: policy, recommendation, reviewDecision: decision } = execution;

  if ((ANALYSIS_AGENT_IDS as readonly string[]).includes(step)) {
    const agentFindings = findings.filter((finding) => finding.agentId === step);
    return (
      <>
        <Section title="Attempts">
          <Attempts runs={runsOf(step)} />
        </Section>
        <Section title={`Findings (${agentFindings.length})`}>
          {agentFindings.length === 0 ? (
            <p className="text-sm text-slate-500">No findings.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {agentFindings.map((finding) => (
                <FindingItem key={finding.id} finding={finding} showAgent={false} />
              ))}
            </ul>
          )}
        </Section>
      </>
    );
  }

  switch (step) {
    case "prepare":
      return (
        <>
          <Details>
            <Detail label="Case">
              <Link to={`/cases/${execution.caseId}?tab=reviews`} className="text-indigo-600 hover:text-indigo-500">
                {execution.caseReference}
              </Link>
            </Detail>
            <Detail label="Autonomy mode">{AUTONOMY_MODE_LABELS[execution.autonomyMode]}</Detail>
            <Detail label="Started">{formatDateTime(execution.startedAt)}</Detail>
            <Detail label="Execution ID" wide>
              <code className="font-mono text-xs">{execution.id}</code>
            </Detail>
          </Details>
          <Callout>The review works from a snapshot of the case taken when it started, so later edits to the case do not change it.</Callout>
        </>
      );
    case "recommendation":
      return (
        <>
          {recommendation ? (
            <RecommendationDetails recommendation={recommendation} findings={findings} onCite={onCite} />
          ) : (
            <p className="text-sm text-slate-500">{NO_RECOMMENDATION[pipeline.recommendation.state] ?? "No recommendation has been made."}</p>
          )}
          <Section title="Attempts">
            <Attempts runs={runsOf("recommendation")} />
          </Section>
        </>
      );
    case "policy":
      return policy ? <PolicyDetails policy={policy} /> : <p className="text-sm text-slate-500">The policy has not been evaluated.</p>;
    case "human_review":
      if (decision || execution.status === "waiting_for_review") return <ReviewPanel execution={execution} onRecorded={onRecorded} />;
      return (
        <p className="text-sm text-slate-500">
          {policy && !policy.requiresHumanReview
            ? "The policy found no exception, so no person needs to review this case."
            : "The review has not reached this step."}
        </p>
      );
    case "outcome":
      return (
        <>
          <Details>
            <Detail label="Status">
              <StatusBadge status={execution.status} />
            </Detail>
            <Detail label="Completed">{execution.completedAt ? formatDateTime(execution.completedAt) : "—"}</Detail>
            <Detail label="Synthetic outcome">{policy?.syntheticOutcome ? humanize(policy.syntheticOutcome) : "None"}</Detail>
            <Detail label="Reviewer decision">{decision ? `${humanize(decision.action)} by ${decision.reviewerId}` : "None"}</Detail>
          </Details>
          <FailureCallout execution={execution} />
          <Callout>Outcomes here are synthetic records only: no account was opened and no banking system was called.</Callout>
        </>
      );
  }
}

/** Details of one pipeline step, in a side drawer. `step` null closes it. */
export function StepDrawer({
  step,
  onClose,
  ...props
}: {
  step: StepId | null;
  onClose: () => void;
  execution: ExecutionSummary;
  findings: Finding[];
  pipeline: Pipeline;
  onCite: (findingId: string) => void;
  onRecorded: () => void;
}) {
  const current = step && props.pipeline[step];
  return (
    <Drawer
      open={step !== null}
      onClose={onClose}
      title={step ? STEP_LABELS[step] : ""}
      description={current ? `${STEP_STATES[current.state].label} · ${current.detail}` : undefined}
    >
      {step && (
        <div className="space-y-6">
          <StepDetails step={step} {...props} />
        </div>
      )}
    </Drawer>
  );
}
