import { z } from "zod";
import { LlmProviderError, parseRetryAfter } from "./llm-error";
import type { LlmProvider } from "./llm-provider";

const ChatCompletionSchema = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  // Usage is informational: a missing or unusual shape is dropped rather than failing the reply.
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      total_tokens: z.number().int().nonnegative(),
    })
    .optional()
    .catch(undefined),
});

/**
 * Calls `POST {baseUrl}/chat/completions` with `fetch`, which aborts both the request and the body read when
 * `signal` aborts. Asks for JSON Schema output without `strict`, because strict mode rejects keywords such as
 * `minLength` and not every compatible API supports it. Failures other than an abort throw `LlmProviderError`.
 */
export function createOpenAiCompatibleProvider(config: { baseUrl: string; apiKey: string; model: string }): LlmProvider {
  return {
    async complete(request, signal) {
      let response: Response;
      try {
        response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          signal,
          headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({
            model: config.model,
            temperature: 0,
            messages: [
              { role: "system", content: request.system },
              { role: "user", content: request.user },
            ],
            response_format: { type: "json_schema", json_schema: request.responseSchema },
          }),
        });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new LlmProviderError("PROVIDER_UNAVAILABLE", `LLM request failed: ${(error as Error).message}`);
      }
      if (!response.ok) {
        await response.body?.cancel();
        const message = `LLM request failed with HTTP ${response.status}`;
        if (response.status === 429) {
          throw new LlmProviderError("RATE_LIMITED", message, parseRetryAfter(response.headers.get("retry-after")));
        }
        throw new LlmProviderError(response.status >= 500 ? "PROVIDER_UNAVAILABLE" : "PROVIDER_REJECTED", message);
      }
      let body: z.infer<typeof ChatCompletionSchema>;
      try {
        body = ChatCompletionSchema.parse(await response.json());
      } catch (error) {
        if (signal.aborted) throw error;
        throw new LlmProviderError("PROVIDER_UNAVAILABLE", "The LLM response body is not a chat completion");
      }
      const { usage } = body;
      return {
        content: body.choices[0]!.message.content,
        model: body.model ?? config.model,
        ...(usage
          ? { tokenUsage: { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens, totalTokens: usage.total_tokens } }
          : {}),
      };
    },
  };
}
