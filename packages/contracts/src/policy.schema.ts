import { z } from "zod";

/** Why the policy gate requires a person. The rules behind each code are in the API's `review-policy.ts`. */
export const PolicyReasonCodeSchema = z.enum([
  "APPROVAL_REQUIRED_BY_MODE",
  "REQUIRED_AGENT_FAILED",
  "RECOMMENDATION_UNKNOWN_FINDING",
  "MANDATORY_DOCUMENT_MISSING",
  "HIGH_SEVERITY_IDENTITY_INCONSISTENCY",
  "HIGH_RISK_INDICATOR",
  "CONFLICTING_FINDINGS",
  "INSUFFICIENT_EVIDENCE",
  "RECOMMENDATION_NOT_APPROVE",
]);

export const PolicyEvaluationSchema = z.object({
  requiresHumanReview: z.boolean(),
  reasonCodes: z.array(PolicyReasonCodeSchema),
  policyVersion: z.string().min(1),
  evaluatedAt: z.iso.datetime(),
});

/** Recorded instead of acting: the prototype never opens an account or calls a banking system. */
export const SyntheticOutcomeSchema = z.enum(["eligible_for_automatic_progression"]);

/** The policy evaluation stored for an execution; `decisionId` is null when no recommendation was accepted. */
export const PolicyRecordSchema = PolicyEvaluationSchema.extend({
  id: z.uuid(),
  decisionId: z.uuid().nullable(),
  syntheticOutcome: SyntheticOutcomeSchema.nullable(),
});

export type PolicyReasonCode = z.infer<typeof PolicyReasonCodeSchema>;
export type PolicyEvaluation = z.infer<typeof PolicyEvaluationSchema>;
export type SyntheticOutcome = z.infer<typeof SyntheticOutcomeSchema>;
export type PolicyRecord = z.infer<typeof PolicyRecordSchema>;
