import type { CaseDetail } from "@onboarding/contracts";
import type pg from "pg";
import type { Agent } from "../agents/agent";
import { buildRecommendationInput } from "../agents/recommendation/recommendation.input";
import {
  RECOMMENDATION_SCHEMA_VERSION,
  RecommendationOutputSchema,
  type RecommendationInput,
  type RecommendationOutput,
} from "../agents/recommendation/recommendation.schema";
import { completeRecommendationRun, listFindings } from "../executions/execution.repository";
import { runAttempts, type AttemptRuntime } from "./agent-attempts";
import { acceptEnvelope, type Accepted, type AgentRunRef } from "./agent-step";

/**
 * Runs the Recommendation Agent on the accepted findings under its retry policy: reuses an existing accepted
 * recommendation, otherwise records each attempt, invokes the agent, and accepts its output only if it matches the
 * schema and every cited finding ID is an accepted finding. The recommendation, run, and event are persisted together.
 */
export async function runRecommendationStep(options: {
  pool: pg.Pool;
  execution: { id: string; caseId: string; caseSnapshot: CaseDetail };
  agent: Agent<RecommendationInput, RecommendationOutput>;
  runtime: AttemptRuntime;
}): Promise<AgentRunRef> {
  const { pool, execution, agent } = options;
  const input = buildRecommendationInput(execution.caseSnapshot, await listFindings(pool, execution.id));
  return runAttempts({
    ...options,
    input,
    schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
    startedEvent: "recommendation_started",
    accept: (result) => acceptRecommendation(result, input, { execution, agent }),
    complete: (run, accepted, durationMs, tokenUsage) =>
      completeRecommendationRun(pool, run, {
        output: accepted.output,
        model: accepted.model,
        promptVersion: agent.promptVersion,
        schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
        durationMs,
        tokenUsage,
      }),
  });
}

function acceptRecommendation(
  result: unknown,
  input: RecommendationInput,
  expected: { execution: { id: string }; agent: { id: string } },
): Accepted<RecommendationOutput> {
  const accepted = acceptEnvelope(result, {
    ...expected,
    outputSchema: RecommendationOutputSchema,
    schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
  });
  if (!accepted.ok) return accepted;

  const acceptedIds = new Set(input.findings.map((finding) => finding.id));
  const unknown = accepted.output.citedFindingIds.filter((id) => !acceptedIds.has(id));
  if (unknown.length) {
    return {
      ok: false,
      error: {
        code: "UNKNOWN_FINDING_REFERENCE",
        message: `The recommendation cites findings that were not accepted: ${unknown.join(", ")}`,
        retryable: true,
      },
    };
  }
  return accepted;
}
