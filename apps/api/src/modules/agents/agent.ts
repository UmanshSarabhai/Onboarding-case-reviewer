import type { AgentError, AgentResult } from "@onboarding/contracts";

export interface AgentExecutionContext {
  executionId: string;
  caseId: string;
  attempt: number;
  signal: AbortSignal;
  /** Set on a repair attempt: the validation error that rejected the previous attempt's output. */
  repairOf?: AgentError;
}

/**
 * A bounded analysis step. Agents return typed results to the supervisor and never write workflow state themselves.
 * Input the agent cannot work with is a failed result with code `INVALID_INPUT` and `retryable: false`.
 */
export interface Agent<Input, Output> {
  readonly id: string;
  readonly version: string;
  readonly promptVersion: string;
  run(input: Input, context: AgentExecutionContext): Promise<AgentResult<Output>>;
}
