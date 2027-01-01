import type { AgentStatus, WorkflowStatus } from "@onboarding/contracts";
import { Ban, CircleCheck, CircleDashed, CirclePause, CircleSlash, CircleX, Clock, Hourglass, type LucideIcon, SkipForward } from "lucide-react";
import { Badge, type BadgeTone } from "./Badge";

/** Workflow and agent statuses; the ones they share (`running`, `completed`, `failed`) mean the same thing. */
export type Status = WorkflowStatus | AgentStatus;

/** In-progress statuses have no icon: they show a pulsing dot instead. */
const STATUSES: Record<Status, { label: string; tone: BadgeTone; icon?: LucideIcon }> = {
  initialising: { label: "Initialising", tone: "indigo" },
  running: { label: "Running", tone: "indigo" },
  waiting_for_review: { label: "Waiting for review", tone: "amber", icon: Hourglass },
  completed: { label: "Completed", tone: "green", icon: CircleCheck },
  completed_with_manual_review: { label: "Completed with manual review", tone: "green", icon: CircleCheck },
  failed: { label: "Failed", tone: "red", icon: CircleX },
  blocked: { label: "Blocked", tone: "red", icon: Ban },
  cancelled: { label: "Cancelled", tone: "neutral", icon: CircleSlash },
  interrupted: { label: "Interrupted", tone: "red", icon: CirclePause },
  pending: { label: "Pending", tone: "neutral", icon: CircleDashed },
  timed_out: { label: "Timed out", tone: "red", icon: Clock },
  skipped: { label: "Skipped", tone: "neutral", icon: SkipForward },
};

export function StatusBadge({ status }: { status: Status }) {
  const { label, tone, icon } = STATUSES[status];
  return (
    <Badge tone={tone} icon={icon} className="whitespace-nowrap">
      {!icon && (
        <span aria-hidden className="relative flex size-2">
          <span className="absolute inline-flex size-full rounded-full bg-indigo-400 opacity-75 motion-safe:animate-ping" />
          <span className="relative inline-flex size-2 rounded-full bg-indigo-500" />
        </span>
      )}
      {label}
    </Badge>
  );
}
