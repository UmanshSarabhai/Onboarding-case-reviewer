import type { ExecutionFailure, ExecutionSummary } from "@onboarding/contracts";
import { ArrowLeft, Bot, Coins, type LucideIcon, Repeat, ShieldCheck, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Badge } from "../../components/ui/Badge";
import { buttonStyles } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime, formatDuration } from "../../lib/format";
import { AUTONOMY_MODE_LABELS } from "./StartReview";

const FAILURE_DESCRIPTIONS: Record<ExecutionFailure["reason"], string> = {
  WORKFLOW_DEADLINE_EXCEEDED: "The review ran past its total time limit and was stopped.",
  WORKFLOW_ERROR: "The workflow hit an unexpected error.",
  INTERRUPTED_BY_RESTART:
    "The API restarted while this review was running, so it stopped. Interrupted reviews are not resumed: start a new review, which takes a fresh snapshot of the case.",
};

export function FailureCallout({ execution }: { execution: ExecutionSummary }) {
  const { failure } = execution;
  if (!failure) return null;
  return (
    <Callout tone="error" title={execution.status === "interrupted" ? "Interrupted because" : "Failure reason"}>
      <code className="font-mono text-xs font-semibold">{failure.reason}</code>: {FAILURE_DESCRIPTIONS[failure.reason]} ({failure.message})
    </Callout>
  );
}

function Stat({ icon: Icon, label, value, hint }: { icon: LucideIcon; label: string; value: ReactNode; hint: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Icon aria-hidden className="size-3.5" />
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

export function ExecutionHeader({ execution, caseLink }: { execution: ExecutionSummary; caseLink: string }) {
  const { metrics, agentRuns } = execution;
  const agentsRun = new Set(agentRuns.map((run) => run.agentId)).size;
  return (
    <>
      <PageHeader
        title={
          <>
            Review of{" "}
            <Link to={caseLink} className="text-indigo-600 hover:text-indigo-500">
              {execution.caseReference}
            </Link>
          </>
        }
        subtitle={`Started ${formatDateTime(execution.startedAt)} · ${execution.completedAt ? `Completed ${formatDateTime(execution.completedAt)}` : "Not completed"}`}
        meta={
          <>
            <StatusBadge status={execution.status} />
            <Badge icon={ShieldCheck}>{AUTONOMY_MODE_LABELS[execution.autonomyMode]}</Badge>
          </>
        }
        actions={
          <Link to={caseLink} className={buttonStyles("secondary")}>
            <ArrowLeft aria-hidden className="size-4" />
            Back to case
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat
          icon={Timer}
          label="Latency"
          value={metrics.latencyMs === null ? "—" : formatDuration(metrics.latencyMs)}
          hint={metrics.latencyMs === null ? "Still running" : "Until the review paused for a person or ended"}
        />
        <Stat icon={Repeat} label="Retries" value={metrics.retryCount} hint="Agent attempts after the first" />
        <Stat
          icon={Coins}
          label="Token usage"
          value={metrics.tokenUsage ? metrics.tokenUsage.totalTokens.toLocaleString() : "—"}
          hint={
            metrics.tokenUsage
              ? `${metrics.tokenUsage.promptTokens.toLocaleString()} prompt + ${metrics.tokenUsage.completionTokens.toLocaleString()} completion`
              : "None reported (deterministic agents and the stub model use no tokens)"
          }
        />
        <Stat icon={Bot} label="Agents run" value={agentsRun} hint={`${agentRuns.length} attempt${agentRuns.length === 1 ? "" : "s"} in total`} />
      </div>
      <FailureCallout execution={execution} />
    </>
  );
}
