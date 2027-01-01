import { type Finding, type Recommendation, type RecommendationOutcome, STUB_MODEL_ID } from "@onboarding/contracts";
import { Cog, Sparkles } from "lucide-react";
import { Badge, type BadgeTone } from "../../components/ui/Badge";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { humanize } from "../../lib/format";
import { Detail, Details } from "./Details";
import type { StepState } from "./pipeline";

const OUTCOME_TONES: Record<RecommendationOutcome, BadgeTone> = { approve: "green", reject: "red", manual_review: "amber" };

/** Why there is no recommendation, from the recommendation step's state. */
export const NO_RECOMMENDATION: Partial<Record<StepState, string>> = {
  skipped: "No recommendation was made because a required agent did not produce a valid result.",
  failed: "The Recommendation Agent did not produce a valid result, so no recommendation was made.",
};

export function RecommendationDetails({
  recommendation,
  findings,
  onCite,
}: {
  recommendation: Recommendation;
  findings: Finding[];
  onCite: (findingId: string) => void;
}) {
  const stub = recommendation.model === STUB_MODEL_ID;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={OUTCOME_TONES[recommendation.outcome]} className="px-3 py-1 text-sm font-semibold">
          {humanize(recommendation.outcome)}
        </Badge>
        {stub ? (
          <Badge icon={Cog}>Deterministic stub</Badge>
        ) : (
          <Badge tone="indigo" icon={Sparkles}>
            {recommendation.model ?? "Unknown model"}
          </Badge>
        )}
      </div>
      <Callout>
        This is a proposal for a reviewer. Nothing has been approved or rejected.
        {stub
          ? " No language model is configured, so a deterministic stub wrote this rationale from the findings."
          : ` Rationale written by model ${recommendation.model ?? "unknown"}.`}
      </Callout>
      <Details>
        <Detail label="Rationale" wide>
          <span className="whitespace-pre-line">{recommendation.rationale}</span>
        </Detail>
        <Detail label="Unresolved issues" wide>
          {recommendation.unresolvedIssues.length === 0 ? (
            "None"
          ) : (
            <ul className="list-disc space-y-1 pl-5">
              {recommendation.unresolvedIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </Detail>
        <Detail label="Cited findings" wide>
          {recommendation.citedFindingIds.length === 0 ? (
            "None"
          ) : (
            <span className="flex flex-wrap gap-1.5">
              {recommendation.citedFindingIds.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onCite(id)}
                  className="cursor-pointer rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-xs text-indigo-700 ring-1 ring-indigo-600/20 transition-colors ring-inset hover:bg-indigo-100"
                >
                  {findings.find((finding) => finding.id === id)?.code ?? id}
                </button>
              ))}
            </span>
          )}
        </Detail>
        <Detail label="Versions (prompt / schema)">
          <span className="font-mono text-xs">
            {recommendation.promptVersion} / {recommendation.schemaVersion}
          </span>
        </Detail>
      </Details>
    </div>
  );
}

export function RecommendationCard({
  recommendation,
  state,
  findings,
  onCite,
}: {
  recommendation: Recommendation | null;
  state: StepState;
  findings: Finding[];
  onCite: (findingId: string) => void;
}) {
  return (
    <Card title="Recommendation">
      {recommendation ? (
        <RecommendationDetails recommendation={recommendation} findings={findings} onCite={onCite} />
      ) : (
        <EmptyState
          icon={Sparkles}
          title={NO_RECOMMENDATION[state] ? "No recommendation" : "No recommendation yet"}
          description={NO_RECOMMENDATION[state] ?? "The Recommendation Agent runs once the analysis agents finish."}
        />
      )}
    </Card>
  );
}
