import { z } from "zod";
import { LlmProviderError } from "../../../providers/llm/llm-error";
import { llmProviderFromEnv, type ChatResponse, type LlmProvider } from "../../../providers/llm/llm-provider";
import type { Agent } from "../agent";
import { buildRecommendationPrompt, RECOMMENDATION_PROMPT_VERSION } from "./recommendation.prompt";
import {
  RECOMMENDATION_AGENT_ID,
  RECOMMENDATION_SCHEMA_VERSION,
  RecommendationOutputSchema,
  type RecommendationInput,
  type RecommendationOutput,
} from "./recommendation.schema";
import { recommendationStubProvider } from "./recommendation.stub";

const { $schema: _, ...outputJsonSchema } = z.toJSONSchema(RecommendationOutputSchema);
const RESPONSE_SCHEMA = { name: "recommendation", schema: outputJsonSchema };

/**
 * Asks the model for a recommendation and returns its reply as the output. It does not validate the reply:
 * the supervisor checks it against the schema and the accepted findings.
 */
export function createRecommendationAgent(provider: LlmProvider): Agent<RecommendationInput, RecommendationOutput> {
  return {
    id: RECOMMENDATION_AGENT_ID,
    version: "1.0.0",
    promptVersion: RECOMMENDATION_PROMPT_VERSION,
    async run(input, context) {
      const started = performance.now();
      const envelope = {
        agentId: RECOMMENDATION_AGENT_ID,
        executionId: context.executionId,
        promptVersion: RECOMMENDATION_PROMPT_VERSION,
        schemaVersion: RECOMMENDATION_SCHEMA_VERSION,
      };
      const prompt = buildRecommendationPrompt(input, context.repairOf);
      let reply: ChatResponse;
      try {
        reply = await provider.complete({ ...prompt, responseSchema: RESPONSE_SCHEMA, demoFault: input.demoFault }, context.signal);
      } catch (error) {
        // Aborts and unexpected errors propagate; the supervisor classifies them.
        if (!(error instanceof LlmProviderError)) throw error;
        const { code, message, retryable, retryAfterMs } = error;
        return {
          ...envelope,
          status: "failed",
          error: { code, message, retryable, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) },
          durationMs: Math.round(performance.now() - started),
        };
      }
      const replied = { ...envelope, model: reply.model, tokenUsage: reply.tokenUsage };
      let output: RecommendationOutput;
      try {
        output = JSON.parse(reply.content);
      } catch {
        return {
          ...replied,
          status: "failed",
          error: { code: "INVALID_OUTPUT", message: "The model reply is not valid JSON", retryable: true },
          durationMs: Math.round(performance.now() - started),
        };
      }
      return { ...replied, status: "completed", output, durationMs: Math.round(performance.now() - started) };
    },
  };
}

/** Uses the configured model, or the deterministic stub when no `LLM_*` variables are set. */
export function createDefaultRecommendationAgent() {
  return createRecommendationAgent(llmProviderFromEnv() ?? recommendationStubProvider);
}
