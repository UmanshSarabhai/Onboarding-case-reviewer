import { STUB_MODEL_ID } from "@onboarding/contracts";
import type { LlmProvider } from "../../../providers/llm/llm-provider";
import { readDelimitedData } from "./recommendation.prompt";
import type { RecommendationInput, RecommendationOutput } from "./recommendation.schema";

/** Incomplete and invalid: the outcome is not an allowed value, and the required lists are missing. */
const MALFORMED_REPLY = JSON.stringify({ outcome: "approved", rationale: "Synthetic demo fault: an incomplete reply." });

/** Like a provider that never answers: settles only when the attempt's signal aborts it. */
function waitForAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * Stands in for a model when no `LLM_*` variables are set. It reads the same prompt a model would and answers from
 * the accepted findings alone: no findings proposes `approve`, any finding proposes `manual_review` citing them all.
 * It never proposes `reject`, which needs judgement a fixed rule does not have.
 *
 * A seeded demo case's synthetic fault makes it misbehave instead, so the failure paths can be shown without a model:
 * `provider_timeout` never answers, and `malformed_output` replies with an invalid object.
 */
export const recommendationStubProvider: LlmProvider = {
  async complete(request, signal) {
    if (request.demoFault === "provider_timeout") return waitForAbort(signal);
    if (request.demoFault === "malformed_output") return { content: MALFORMED_REPLY, model: STUB_MODEL_ID };

    const { findings } = readDelimitedData(request.user) as RecommendationInput;
    const output: RecommendationOutput = findings.length
      ? {
          outcome: "manual_review",
          rationale:
            `The analysis agents reported ${findings.length} finding(s) ` +
            `(${["high", "medium", "low"].map((s) => `${findings.filter((f) => f.severity === s).length} ${s}`).join(", ")} severity). ` +
            "A person should review each one before the case progresses.",
          unresolvedIssues: findings.map((finding) => `${finding.code}: ${finding.description}`),
          citedFindingIds: findings.map((finding) => finding.id),
        }
      : {
          outcome: "approve",
          rationale: "None of the three analysis agents reported a finding, so nothing stands in the way of the case.",
          unresolvedIssues: [],
          citedFindingIds: [],
        };
    return { content: JSON.stringify(output), model: STUB_MODEL_ID };
  },
};
