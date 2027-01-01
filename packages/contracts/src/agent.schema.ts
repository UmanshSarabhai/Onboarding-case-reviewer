import { z } from "zod";

export const AgentStatusSchema = z.enum(["pending", "running", "completed", "failed", "timed_out", "skipped"]);

export const AgentErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  retryable: z.boolean(),
  /** A rate-limited provider's guidance on how long to wait before retrying. */
  retryAfterMs: z.number().int().nonnegative().optional(),
});

/** Tokens one model call used, as the provider reported them. */
export const TokenUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

/** The envelope every agent returns, with the agent-specific output schema plugged in. */
export function agentResultSchema<T>(output: z.ZodType<T>) {
  const envelope = {
    agentId: z.string().min(1),
    executionId: z.uuid(),
    durationMs: z.number().int().nonnegative(),
    model: z.string().optional(),
    /** Present only when the agent called a model whose provider reported usage. */
    tokenUsage: TokenUsageSchema.optional(),
    promptVersion: z.string().min(1),
    schemaVersion: z.string().min(1),
  };
  return z.discriminatedUnion("status", [
    z.object({ ...envelope, status: z.literal("completed"), output }),
    z.object({ ...envelope, status: z.literal("failed"), error: AgentErrorSchema }),
  ]);
}

export type AgentStatus = z.infer<typeof AgentStatusSchema>;
export type AgentError = z.infer<typeof AgentErrorSchema>;
export type TokenUsage = z.infer<typeof TokenUsageSchema>;
export type AgentResult<T> = z.infer<ReturnType<typeof agentResultSchema<T>>>;
