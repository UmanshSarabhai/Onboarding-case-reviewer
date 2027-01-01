import type { EvidenceReference, Finding, FindingSeverity } from "@onboarding/contracts";
import { ChevronRight, SearchCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, type BadgeTone } from "../../components/ui/Badge";
import { Card } from "../../components/ui/Card";
import { cx } from "../../components/ui/cx";
import { EmptyState } from "../../components/ui/EmptyState";
import { humanize } from "../../lib/format";

const SEVERITY_TONES: Record<FindingSeverity, BadgeTone> = { high: "red", medium: "amber", low: "neutral" };
const SEVERITY_ORDER: FindingSeverity[] = ["high", "medium", "low"];

const evidenceText = (ref: EvidenceReference) =>
  `${ref.sourceId} → ${ref.field}${ref.observedValue === undefined ? "" : ` = "${ref.observedValue}"`}`;

/** One finding with its evidence collapsed to the first reference. */
export function FindingItem({ finding, highlighted = false, showAgent = true }: { finding: Finding; highlighted?: boolean; showAgent?: boolean }) {
  const [first, ...rest] = finding.evidenceReferences;
  return (
    <li id={`finding-${finding.id}`} className={cx("scroll-mt-24 px-5 py-4 transition-colors duration-700", highlighted && "bg-indigo-50")}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={SEVERITY_TONES[finding.severity]}>{humanize(finding.severity)}</Badge>
        <code className="font-mono text-xs font-semibold text-slate-900">{finding.code}</code>
        {showAgent && <span className="text-xs text-slate-500">{humanize(finding.agentId)}</span>}
      </div>
      <p className="mt-1.5 text-sm text-slate-700">{finding.description}</p>
      <details className="group mt-2">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-slate-500 hover:text-slate-700 [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3.5 shrink-0 transition-transform group-open:rotate-90" />
          <span className="font-medium">Evidence</span>
          <span className="truncate font-mono group-open:hidden">{evidenceText(first)}</span>
          {rest.length > 0 && <span className="shrink-0 group-open:hidden">+{rest.length} more</span>}
        </summary>
        <ul className="mt-2 space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          {finding.evidenceReferences.map((ref, index) => (
            <li key={index} className="font-mono text-xs break-all text-slate-600">
              {evidenceText(ref)}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

/** Findings from every agent, most severe first, filterable by agent. `highlight` scrolls to a finding and tints it. */
export function FindingsCard({ findings, live, highlight }: { findings: Finding[]; live: boolean; highlight: { id: string } | null }) {
  const [agent, setAgent] = useState("all");
  const [shownHighlight, setShownHighlight] = useState(highlight);
  if (highlight !== shownHighlight) {
    setShownHighlight(highlight);
    if (highlight) setAgent("all");
  }
  useEffect(() => {
    if (highlight) document.getElementById(`finding-${highlight.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlight]);

  const agentIds = [...new Set(findings.map((finding) => finding.agentId))];
  const shown = findings
    .filter((finding) => agent === "all" || finding.agentId === agent)
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const filters = [
    { id: "all", label: "All", count: findings.length },
    ...agentIds.map((id) => ({ id, label: humanize(id), count: findings.filter((finding) => finding.agentId === id).length })),
  ];

  return (
    <Card title="Findings" description="What the analysis agents reported, with the evidence each one points at." flush>
      {findings.length === 0 ? (
        <EmptyState
          icon={SearchCheck}
          title={live ? "No findings yet" : "No findings"}
          description={live ? "Findings appear here as each agent completes." : "The agents reported nothing to flag."}
        />
      ) : (
        <>
          <div role="group" aria-label="Filter by agent" className="flex flex-wrap gap-1.5 border-b border-slate-100 px-5 py-3">
            {filters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={agent === filter.id}
                onClick={() => setAgent(filter.id)}
                className={cx(
                  "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  agent === filter.id ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                )}
              >
                {filter.label} <span className={agent === filter.id ? "text-indigo-100" : "text-slate-400"}>{filter.count}</span>
              </button>
            ))}
          </div>
          <ul className="divide-y divide-slate-100">
            {shown.map((finding) => (
              <FindingItem key={finding.id} finding={finding} highlighted={highlight?.id === finding.id} />
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
