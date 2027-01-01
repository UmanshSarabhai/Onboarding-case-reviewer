import type { DemoFault, TokenUsage } from "@onboarding/contracts";
import { createCallLimiter } from "./call-limiter";
import { createOpenAiCompatibleProvider } from "./openai-compatible.provider";

export interface ChatRequest {
  system: string;
  user: string;
  /** JSON Schema the reply should follow. Providers may ignore it, so callers still validate the reply. */
  responseSchema: { name: string; schema: Record<string, unknown> };
  /** A seeded demo case's synthetic fault. It is not part of the prompt; only the deterministic stub acts it out. */
  demoFault?: DemoFault;
}

export interface ChatResponse {
  content: string;
  /** The model that produced the reply, as the provider reports it. */
  model: string;
  /** Present only when the provider reported usage. */
  tokenUsage?: TokenUsage;
}

/**
 * A chat model behind a provider-neutral interface. Implementations must stop work when `signal` aborts, and
 * report other failures as an `LlmProviderError` so they can be classified without reading messages.
 */
export interface LlmProvider {
  complete(request: ChatRequest, signal: AbortSignal): Promise<ChatResponse>;
}

const LLM_ENV = ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL"] as const;

/** Free model tiers have tight rate limits, so at most this many model calls run at once in the whole process. */
export const MAX_CONCURRENT_LLM_CALLS = 2;
const llmCalls = createCallLimiter(MAX_CONCURRENT_LLM_CALLS);

/** The configured model provider, or `undefined` when none of the `LLM_*` variables is set. */
export function llmProviderFromEnv(env: NodeJS.ProcessEnv = process.env): LlmProvider | undefined {
  const missing = LLM_ENV.filter((name) => !env[name]);
  if (missing.length === LLM_ENV.length) return undefined;
  if (missing.length) throw new Error(`Set all of ${LLM_ENV.join(", ")} or none of them; missing ${missing.join(", ")}`);
  return llmCalls.limit(
    createOpenAiCompatibleProvider({ baseUrl: env.LLM_BASE_URL!, apiKey: env.LLM_API_KEY!, model: env.LLM_MODEL! }),
  );
}
