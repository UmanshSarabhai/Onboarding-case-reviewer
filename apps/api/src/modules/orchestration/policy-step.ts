import type { PolicyReasonCode } from "@onboarding/contracts";
import type pg from "pg";
import {
  findPolicyEvaluation,
  findRecommendation,
  listAgentRunOutcomes,
  listFindings,
  loadExecutionForRun,
  recordPolicyEvaluation,
} from "../executions/execution.repository";
import { evaluatePolicy } from "../policies/review-policy";

/** What the checkpoint keeps about the policy gate; the full evaluation lives in `policy_evaluations`. */
export interface PolicyRef {
  requiresHumanReview: boolean;
  reasonCodes: PolicyReasonCode[];
}

/**
 * Evaluates the policy once per execution from persisted facts and records it with its event. A re-run returns the
 * stored evaluation instead of evaluating again. With no exception, the outcome recorded is synthetic only.
 */
export async function runPolicyGate(pool: pg.Pool, executionId: string): Promise<PolicyRef> {
  if (!(await findPolicyEvaluation(pool, executionId))) {
    const execution = await loadExecutionForRun(pool, executionId);
    const recommendation = await findRecommendation(pool, executionId);
    const evaluation = evaluatePolicy(
      {
        autonomyMode: execution.autonomyMode,
        agentRuns: await listAgentRunOutcomes(pool, executionId),
        findings: await listFindings(pool, executionId),
        recommendation,
      },
      new Date(),
    );
    await recordPolicyEvaluation(pool, executionId, {
      evaluation,
      decisionId: recommendation?.id ?? null,
      syntheticOutcome: evaluation.requiresHumanReview ? null : "eligible_for_automatic_progression",
    });
  }
  const stored = (await findPolicyEvaluation(pool, executionId))!;
  return { requiresHumanReview: stored.requiresHumanReview, reasonCodes: stored.reasonCodes };
}
