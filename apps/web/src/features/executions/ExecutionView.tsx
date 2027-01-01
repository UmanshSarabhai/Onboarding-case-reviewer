import type { ExecutionSummary, Finding } from "@onboarding/contracts";
import { useEffect, useRef, useState } from "react";
import { useBreadcrumbs } from "../../components/layout/breadcrumbs";
import { Callout } from "../../components/ui/Callout";
import { Skeleton } from "../../components/ui/Skeleton";
import { fetchExecution, fetchFindings } from "../../lib/api";
import { EventTimeline } from "./EventTimeline";
import { ExecutionHeader } from "./ExecutionHeader";
import { FindingsCard } from "./FindingsCard";
import { derivePipeline, type StepId } from "./pipeline";
import { PipelineDiagram } from "./PipelineDiagram";
import { PolicyCard } from "./PolicyCard";
import { RecommendationCard } from "./RecommendationCard";
import { ReviewPanel } from "./ReviewPanel";
import { StepDrawer } from "./StepDrawer";
import { useExecutionEvents } from "./useExecutionEvents";

const HIGHLIGHT_MS = 2000;

function LoadingExecution() {
  return (
    <div aria-busy className="space-y-6">
      <span className="sr-only">Loading review…</span>
      <div>
        <Skeleton className="h-8 w-72" />
        <Skeleton className="mt-3 h-4 w-96" />
        <Skeleton className="mt-4 h-6 w-64" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-80 rounded-xl" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
    </div>
  );
}

export function ExecutionView({ executionId }: { executionId: string }) {
  const [execution, setExecution] = useState<ExecutionSummary | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [step, setStep] = useState<StepId | null>(null);
  const [highlight, setHighlight] = useState<{ id: string } | null>(null);
  const { events, connection } = useExecutionEvents(executionId);
  const lastSequence = events.at(-1)?.sequenceNumber ?? 0;
  const caseLink = execution && `/cases/${execution.caseId}?tab=reviews`;
  useBreadcrumbs([
    { label: "Cases", to: "/" },
    ...(execution && caseLink ? [{ label: execution.caseReference, to: caseLink }] : []),
    { label: "Review" },
  ]);

  // Every event commits with the records it describes, so reloading when a new event arrives shows them. Events can
  // arrive faster than a reload takes, so a reload still in flight is applied unless a newer one has landed first.
  const requested = useRef(0);
  const applied = useRef(0);
  useEffect(() => {
    const request = ++requested.current;
    Promise.all([fetchExecution(executionId), fetchFindings(executionId)]).then(
      ([summary, found]) => {
        if (request < applied.current) return;
        applied.current = request;
        setExecution(summary);
        setFindings(found);
      },
      (e: Error) => setError(e.message),
    );
  }, [executionId, lastSequence, reloads]);

  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const reload = () => setReloads((n) => n + 1);
  const cite = (findingId: string) => {
    setStep(null);
    setHighlight({ id: findingId });
  };

  if (!execution || !caseLink) {
    return error ? <Callout tone="error" title="Could not load execution">{error}</Callout> : <LoadingExecution />;
  }

  const pipeline = derivePipeline(execution, events, findings);
  const live = execution.status === "initialising" || execution.status === "running";
  return (
    <div className="space-y-6">
      <ExecutionHeader execution={execution} caseLink={caseLink} />
      {error && <Callout tone="error" title="Could not load execution">{error}</Callout>}
      <PipelineDiagram pipeline={pipeline} onSelect={setStep} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-6">
          <RecommendationCard recommendation={execution.recommendation} state={pipeline.recommendation.state} findings={findings} onCite={cite} />
          <PolicyCard policy={execution.policyEvaluation} />
          <FindingsCard findings={findings} live={live} highlight={highlight} />
        </div>
        <aside className="space-y-6 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:p-1 lg:-m-1">
          <ReviewPanel execution={execution} onRecorded={reload} />
          <EventTimeline events={events} connection={connection} />
        </aside>
      </div>
      <StepDrawer
        step={step}
        onClose={() => setStep(null)}
        execution={execution}
        findings={findings}
        pipeline={pipeline}
        onCite={cite}
        onRecorded={reload}
      />
    </div>
  );
}
