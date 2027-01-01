import {
  Camera,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  FileCheck,
  Flag,
  Hourglass,
  LoaderCircle,
  type LucideIcon,
  RotateCw,
  Scale,
  ShieldAlert,
  Sparkles,
  UserCheck,
  UserRound,
} from "lucide-react";
import { Card } from "../../components/ui/Card";
import { cx } from "../../components/ui/cx";
import { ANALYSIS_AGENT_IDS, type Pipeline, STEP_LABELS, type StepId, type StepState } from "./pipeline";

const STEP_ICONS: Record<StepId, LucideIcon> = {
  prepare: Camera,
  document_completeness: FileCheck,
  identity_consistency: UserCheck,
  risk_indicator: ShieldAlert,
  recommendation: Sparkles,
  policy: Scale,
  human_review: UserRound,
  outcome: Flag,
};

export const STEP_STATES: Record<StepState, { label: string; icon: LucideIcon; node: string; text: string; iconBox: string }> = {
  pending: { label: "Pending", icon: CircleDashed, node: "border-slate-200 bg-white", text: "text-slate-500", iconBox: "bg-slate-100 text-slate-400" },
  running: { label: "Running", icon: LoaderCircle, node: "border-indigo-300 bg-white", text: "text-indigo-600", iconBox: "bg-indigo-50 text-indigo-600" },
  retrying: { label: "Retrying", icon: RotateCw, node: "border-amber-300 bg-amber-50/60", text: "text-amber-700", iconBox: "bg-amber-100 text-amber-700" },
  completed: { label: "Completed", icon: CircleCheck, node: "border-emerald-200 bg-white", text: "text-emerald-700", iconBox: "bg-emerald-50 text-emerald-600" },
  failed: { label: "Failed", icon: CircleX, node: "border-red-300 bg-red-50/60", text: "text-red-700", iconBox: "bg-red-100 text-red-600" },
  waiting: { label: "Waiting", icon: Hourglass, node: "border-amber-300 bg-amber-50", text: "text-amber-700", iconBox: "bg-amber-100 text-amber-700" },
  skipped: { label: "Skipped", icon: CircleMinus, node: "border-dashed border-slate-300 bg-slate-50", text: "text-slate-400", iconBox: "bg-slate-100 text-slate-400" },
};

function Node({ id, pipeline, onSelect }: { id: StepId; pipeline: Pipeline; onSelect: (id: StepId) => void }) {
  const { state, detail } = pipeline[id];
  const style = STEP_STATES[state];
  const Icon = STEP_ICONS[id];
  const StateIcon = style.icon;
  const active = state === "running" || state === "retrying";
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => onSelect(id)}
      className={cx(
        "relative w-full min-w-0 cursor-pointer rounded-xl border p-3 text-left shadow-xs transition hover:-translate-y-px hover:shadow-md",
        style.node,
      )}
    >
      {active && (
        <span
          aria-hidden
          className={cx(
            "absolute -inset-1.5 rounded-2xl border-2 motion-safe:animate-pulse",
            state === "running" ? "border-indigo-400/60" : "border-amber-400/60",
          )}
        />
      )}
      <span className="flex items-center gap-2">
        <span className={cx("flex size-7 shrink-0 items-center justify-center rounded-lg", style.iconBox)}>
          <Icon aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 text-[13px] leading-tight font-medium text-slate-900">{STEP_LABELS[id]}</span>
      </span>
      <span className={cx("mt-2.5 flex items-center gap-1 text-xs font-medium", style.text)}>
        <StateIcon aria-hidden className={cx("size-3.5 shrink-0", state === "running" && "motion-safe:animate-spin")} />
        {style.label}
      </span>
      <span className="mt-0.5 block truncate text-xs text-slate-500" title={detail}>
        {detail}
      </span>
    </button>
  );
}

const Connector = () => <span aria-hidden className="h-px w-4 shrink-0 bg-slate-300" />;

/** Joins the parallel agents: a vertical rail on each side, from the first node's middle to the last node's. */
function Rail({ index, side }: { index: number; side: "left" | "right" }) {
  const last = ANALYSIS_AGENT_IDS.length - 1;
  return (
    <span
      aria-hidden
      className={cx(
        "absolute w-px bg-slate-300",
        side === "left" ? "left-0" : "right-0",
        index === 0 ? "top-1/2 bottom-0" : index === last ? "top-0 bottom-1/2" : "inset-y-0",
      )}
    />
  );
}

/** The review workflow as a left-to-right diagram: prepare, three agents in parallel, then the single-track steps. */
export function PipelineDiagram({ pipeline, onSelect }: { pipeline: Pipeline; onSelect: (id: StepId) => void }) {
  const column = "min-w-0 flex-1";
  return (
    <Card title="Pipeline" description="Each step updates live as the review runs. Select a step for its details.">
      <div className="-mx-1 overflow-x-auto px-1 py-1">
        <div className="flex min-w-[62rem] items-center">
          <div className={column}>
            <Node id="prepare" pipeline={pipeline} onSelect={onSelect} />
          </div>
          <Connector />
          <div role="group" aria-label="Analysis agents, run in parallel" className="flex min-w-0 flex-[1.15] flex-col">
            {ANALYSIS_AGENT_IDS.map((id, index) => (
              <div key={id} className="relative flex items-center py-1.5">
                <Rail index={index} side="left" />
                <Connector />
                <Node id={id} pipeline={pipeline} onSelect={onSelect} />
                <Connector />
                <Rail index={index} side="right" />
              </div>
            ))}
          </div>
          {(["recommendation", "policy", "human_review", "outcome"] as const).map((id) => (
            <div key={id} className="flex min-w-0 flex-1 items-center">
              <Connector />
              <div className={column}>
                <Node id={id} pipeline={pipeline} onSelect={onSelect} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
