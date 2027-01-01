import type {
  AgentStatus,
  AutonomyMode,
  Finding,
  PolicyEvaluation,
  PolicyReasonCode,
  Recommendation,
} from "@onboarding/contracts";
import { DOCUMENT_COMPLETENESS_AGENT_ID } from "../agents/document/document-completeness.schema";
import { IDENTITY_CONSISTENCY_AGENT_ID } from "../agents/identity/identity-consistency.schema";
import { RECOMMENDATION_AGENT_ID } from "../agents/recommendation/recommendation.schema";
import { RISK_INDICATOR_AGENT_ID } from "../agents/risk/risk-indicator.schema";
import { RISK_RULE_IDS } from "../agents/risk/risk-rules";

/**
 * The deterministic gate between a recommendation and any progression. Changing a rule means a new version, so
 * historical executions keep the version that produced their outcome.
 */
export const POLICY_VERSION = "policy.v1";

/** Structured facts the gate evaluates. It never reads a model's confidence or rationale. */
export interface PolicyFacts {
  autonomyMode: AutonomyMode;
  /** Every attempt of every agent in the execution. */
  agentRuns: { agentId: string; status: AgentStatus; errorCode: string | null }[];
  findings: Pick<Finding, "id" | "agentId" | "code" | "severity" | "evidenceReferences">[];
  /** The accepted recommendation, or null when none was accepted. */
  recommendation: Pick<Recommendation, "outcome" | "citedFindingIds"> | null;
}

const REQUIRED_AGENT_IDS = [
  DOCUMENT_COMPLETENESS_AGENT_ID,
  IDENTITY_CONSISTENCY_AGENT_ID,
  RISK_INDICATOR_AGENT_ID,
  RECOMMENDATION_AGENT_ID,
];

/** Findings meaning the evidence is expired, empty, uncorroborated, or could not be decided. */
const EVIDENCE_GAP_CODES = new Set([
  "DOCUMENT_EXPIRED",
  "MANDATORY_FIELD_EMPTY",
  "IDENTITY_NOT_CORROBORATED",
  "IDENTITY_VALUE_AMBIGUOUS",
  "NAME_PARTIAL_MATCH",
  "RISK_RULE_INCONCLUSIVE",
]);

const RISK_RULES: ReadonlySet<string> = new Set(RISK_RULE_IDS);

/**
 * Two findings conflict when different agents cite the same snapshot location (`sourceId` and `field`) with
 * different observed values. Every agent reads the same immutable snapshot, so at least one of them misread it.
 */
function hasConflictingFindings(findings: PolicyFacts["findings"]): boolean {
  const seen = new Map<string, { agentId: string; observedValue: string }[]>();
  for (const finding of findings) {
    for (const { sourceId, field, observedValue } of finding.evidenceReferences) {
      if (observedValue === undefined) continue;
      const key = `${sourceId}\u0000${field}`;
      const earlier = seen.get(key) ?? [];
      if (earlier.some((e) => e.agentId !== finding.agentId && e.observedValue !== observedValue)) return true;
      seen.set(key, [...earlier, { agentId: finding.agentId, observedValue }]);
    }
  }
  return false;
}

/**
 * Rules in reason-code order. Each returns true when its exception applies. `ADDRESS_MISMATCH` (medium, possibly
 * explainable) raises none on its own: it can progress only if the Recommendation Agent proposed `approve`.
 */
const RULES: [PolicyReasonCode, (facts: PolicyFacts) => boolean][] = [
  ["APPROVAL_REQUIRED_BY_MODE", (f) => f.autonomyMode === "human_approval_required"],
  [
    "REQUIRED_AGENT_FAILED",
    (f) => REQUIRED_AGENT_IDS.some((id) => !f.agentRuns.some((run) => run.agentId === id && run.status === "completed")),
  ],
  [
    "RECOMMENDATION_UNKNOWN_FINDING",
    (f) =>
      f.agentRuns.some((run) => run.errorCode === "UNKNOWN_FINDING_REFERENCE") ||
      (f.recommendation?.citedFindingIds.some((id) => !f.findings.some((finding) => finding.id === id)) ?? false),
  ],
  ["MANDATORY_DOCUMENT_MISSING", (f) => f.findings.some((x) => x.code === "REQUIRED_DOCUMENT_MISSING")],
  [
    "HIGH_SEVERITY_IDENTITY_INCONSISTENCY",
    (f) => f.findings.some((x) => x.agentId === IDENTITY_CONSISTENCY_AGENT_ID && x.severity === "high"),
  ],
  // Every configured risk rule marks a high-risk indicator, whatever its finding severity.
  ["HIGH_RISK_INDICATOR", (f) => f.findings.some((x) => x.agentId === RISK_INDICATOR_AGENT_ID && RISK_RULES.has(x.code))],
  ["CONFLICTING_FINDINGS", (f) => hasConflictingFindings(f.findings)],
  ["INSUFFICIENT_EVIDENCE", (f) => f.findings.some((x) => EVIDENCE_GAP_CODES.has(x.code))],
  // Only a proposed approval can progress without a person; the model can make the gate stricter, never looser.
  ["RECOMMENDATION_NOT_APPROVE", (f) => f.recommendation !== null && f.recommendation.outcome !== "approve"],
];

/** Pure and deterministic: the same facts and time always give the same evaluation. */
export function evaluatePolicy(facts: PolicyFacts, evaluatedAt: Date): PolicyEvaluation {
  const reasonCodes = RULES.filter(([, applies]) => applies(facts)).map(([code]) => code);
  return {
    requiresHumanReview: reasonCodes.length > 0,
    reasonCodes,
    policyVersion: POLICY_VERSION,
    evaluatedAt: evaluatedAt.toISOString(),
  };
}
