import type { WorkflowEvent, WorkflowEventType } from "@onboarding/contracts";
import {
  Bot,
  ChevronRight,
  CircleCheck,
  CircleX,
  Flag,
  Hourglass,
  Layers,
  type LucideIcon,
  Play,
  RotateCw,
  Scale,
  Sparkles,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Card } from "../../components/ui/Card";
import { cx } from "../../components/ui/cx";
import { EmptyState } from "../../components/ui/EmptyState";
import { formatRelative, humanize } from "../../lib/format";
import type { TraceConnection } from "./useExecutionEvents";

const CONNECTION_TEXT: Record<TraceConnection, string> = {
  connecting: "Connecting to the live trace…",
  live: "Live: events appear as they are recorded.",
  reconnecting: "Connection lost. Reconnecting, then catching up from the last event received…",
  ended: "The execution has finished. This is its full recorded trace.",
};

const CONNECTION_INDICATOR: Record<TraceConnection, { label: string; dot: string; pulse: boolean }> = {
  connecting: { label: "Connecting", dot: "bg-indigo-500", pulse: true },
  live: { label: "Live", dot: "bg-emerald-500", pulse: true },
  reconnecting: { label: "Reconnecting", dot: "bg-amber-500", pulse: true },
  ended: { label: "Ended", dot: "bg-slate-400", pulse: false },
};

const INDIGO = "bg-indigo-50 text-indigo-600";
const GREEN = "bg-emerald-50 text-emerald-600";
const AMBER = "bg-amber-50 text-amber-600";
const RED = "bg-red-50 text-red-600";
const NEUTRAL = "bg-slate-100 text-slate-500";

const EVENTS: Record<WorkflowEventType, { label: string; icon: LucideIcon; tone: string }> = {
  execution_started: { label: "Review started", icon: Play, tone: INDIGO },
  agent_queued: { label: "Agent queued", icon: Bot, tone: NEUTRAL },
  agent_started: { label: "Agent started", icon: Bot, tone: INDIGO },
  agent_completed: { label: "Agent completed", icon: CircleCheck, tone: GREEN },
  agent_failed: { label: "Agent attempt failed", icon: CircleX, tone: RED },
  agent_retry_started: { label: "Agent retry started", icon: RotateCw, tone: AMBER },
  findings_aggregated: { label: "Findings aggregated", icon: Layers, tone: NEUTRAL },
  recommendation_started: { label: "Recommendation started", icon: Sparkles, tone: INDIGO },
  recommendation_completed: { label: "Recommendation made", icon: Sparkles, tone: GREEN },
  policy_evaluated: { label: "Policy evaluated", icon: Scale, tone: NEUTRAL },
  human_review_required: { label: "Waiting for human review", icon: Hourglass, tone: AMBER },
  human_decision_recorded: { label: "Human decision recorded", icon: UserRound, tone: GREEN },
  execution_completed: { label: "Review completed", icon: Flag, tone: GREEN },
  execution_failed: { label: "Review failed", icon: CircleX, tone: RED },
  execution_blocked: { label: "Review blocked", icon: CircleX, tone: RED },
  execution_interrupted: { label: "Review interrupted", icon: CircleX, tone: RED },
};

const plural = (count: unknown, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A one-line reading of the payload's main facts; the raw payload stays one click away. */
function summary({ type, payload: p }: WorkflowEvent): string | null {
  switch (type) {
    case "agent_started":
    case "recommendation_started":
      return `Attempt ${p.attempt}`;
    case "agent_retry_started":
      return `Attempt ${p.attempt} after ${p.previousErrorCode}`;
    case "agent_completed":
    case "findings_aggregated":
      return plural(p.findingCount, "finding");
    case "agent_failed":
      return `${(p.error as { code?: string } | undefined)?.code ?? "Failed"}${p.willRetry ? " · will retry" : ""}`;
    case "recommendation_completed":
      return humanize(String(p.outcome));
    case "policy_evaluated":
      return p.requiresHumanReview ? "Human review required" : "No human review required";
    case "human_review_required":
      return plural((p.reasonCodes as unknown[]).length, "reason code");
    case "human_decision_recorded":
      return `${humanize(String(p.action))} by ${p.reviewerId}`;
    case "execution_completed":
      return humanize(String(p.status));
    case "execution_failed":
    case "execution_interrupted":
      return String(p.reason);
    default:
      return null;
  }
}

const exactTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3 });

/** Re-renders every few seconds so relative times stay current. */
function useNow(intervalMs: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function EventTimeline({ events, connection }: { events: WorkflowEvent[]; connection: TraceConnection }) {
  const now = useNow(10_000);
  const indicator = CONNECTION_INDICATOR[connection];
  return (
    <Card
      title="Execution trace"
      description={`${CONNECTION_TEXT[connection]} Closing this page does not stop the review.`}
      actions={
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <span aria-hidden className="relative flex size-2">
            {indicator.pulse && <span className={cx("absolute inline-flex size-full rounded-full opacity-75 motion-safe:animate-ping", indicator.dot)} />}
            <span className={cx("relative inline-flex size-2 rounded-full", indicator.dot)} />
          </span>
          {indicator.label}
        </span>
      }
      flush
    >
      {events.length === 0 ? (
        <EmptyState icon={Hourglass} title="No events yet" />
      ) : (
        <ol className="px-5 py-4">
          {events.map((event, index) => {
            const { label, icon: Icon, tone } = EVENTS[event.type];
            const line = [event.agentId && humanize(event.agentId), summary(event)].filter(Boolean).join(" · ");
            return (
              <li key={event.sequenceNumber} className="relative flex gap-3 pb-4 last:pb-0">
                {index < events.length - 1 && <span aria-hidden className="absolute top-8 bottom-1 left-3.5 w-px bg-slate-200" />}
                <span className={cx("flex size-7 shrink-0 items-center justify-center rounded-full", tone)}>
                  <Icon aria-hidden className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900">{label}</p>
                    <time dateTime={event.timestamp} title={exactTime(event.timestamp)} className="shrink-0 text-xs text-slate-400">
                      {formatRelative(event.timestamp, now)}
                    </time>
                  </div>
                  {line && <p className="text-xs text-slate-500">{line}</p>}
                  <details className="group mt-1">
                    <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-slate-400 hover:text-slate-600 [&::-webkit-details-marker]:hidden">
                      <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90" />
                      #{event.sequenceNumber} · {exactTime(event.timestamp)}
                    </summary>
                    <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-50 p-2 font-mono text-[11px] leading-4 text-slate-600">
                      {JSON.stringify({ type: event.type, agentId: event.agentId, ...event.payload }, null, 2)}
                    </pre>
                  </details>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
