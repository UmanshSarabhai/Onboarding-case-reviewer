import type { PolicyReasonCode, PolicyRecord } from "@onboarding/contracts";
import { CircleCheck, Scale, UserRound } from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { EmptyState } from "../../components/ui/EmptyState";
import { formatDateTime, humanize } from "../../lib/format";
import { Detail, Details } from "./Details";

const REASON_DESCRIPTIONS: Record<PolicyReasonCode, string> = {
  APPROVAL_REQUIRED_BY_MODE: "The selected autonomy mode requires a person to approve every case.",
  REQUIRED_AGENT_FAILED: "A required agent did not produce a valid result.",
  RECOMMENDATION_UNKNOWN_FINDING: "The recommendation cited a finding that was not accepted.",
  MANDATORY_DOCUMENT_MISSING: "A mandatory document is missing.",
  HIGH_SEVERITY_IDENTITY_INCONSISTENCY: "Identity details differ between the application and a document.",
  HIGH_RISK_INDICATOR: "A configured risk rule was triggered.",
  CONFLICTING_FINDINGS: "Two agents report different values for the same piece of evidence.",
  INSUFFICIENT_EVIDENCE: "Evidence is expired, empty, uncorroborated, or could not be decided.",
  RECOMMENDATION_NOT_APPROVE: "The recommendation did not propose approval.",
};

export function PolicyDetails({ policy }: { policy: PolicyRecord }) {
  return (
    <div className="space-y-5">
      {policy.requiresHumanReview ? (
        <Badge tone="amber" icon={UserRound}>
          Human review required
        </Badge>
      ) : (
        <Badge tone="green" icon={CircleCheck}>
          No human review required
        </Badge>
      )}
      {policy.reasonCodes.length > 0 && (
        <ul className="space-y-2">
          {policy.reasonCodes.map((code) => (
            <li key={code} className="rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
              <code className="font-mono text-xs font-semibold text-amber-900">{code}</code>
              <p className="mt-0.5 text-sm text-amber-900/80">{REASON_DESCRIPTIONS[code]}</p>
            </li>
          ))}
        </ul>
      )}
      <Details className="sm:grid-cols-3">
        <Detail label="Reason codes">{policy.reasonCodes.length === 0 ? "None" : policy.reasonCodes.length}</Detail>
        <Detail label="Policy version">
          <span className="font-mono text-xs">{policy.policyVersion}</span>
        </Detail>
        <Detail label="Evaluated">{formatDateTime(policy.evaluatedAt)}</Detail>
        <Detail label="Synthetic outcome">{policy.syntheticOutcome ? humanize(policy.syntheticOutcome) : "None"}</Detail>
      </Details>
      {policy.syntheticOutcome && (
        <Callout>
          No policy exception was found, so the recommendation is recorded as eligible for automatic progression. This is a
          synthetic record only: no account was opened and no banking system was called.
        </Callout>
      )}
    </div>
  );
}

export function PolicyCard({ policy }: { policy: PolicyRecord | null }) {
  return (
    <Card title="Policy evaluation">
      {policy ? (
        <PolicyDetails policy={policy} />
      ) : (
        <EmptyState icon={Scale} title="Not evaluated yet" description="The policy has not been evaluated." />
      )}
    </Card>
  );
}
