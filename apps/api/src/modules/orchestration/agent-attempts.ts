import { TokenUsageSchema, type AgentError, type AgentStatus, type TokenUsage, type WorkflowEventType } from "@onboarding/contracts";
import type pg from "pg";
import type { Agent } from "../agents/agent";
import { failAgentRun, listAgentAttempts, startAgentRun } from "../executions/execution.repository";
import type { Accepted, AgentRunRef } from "./agent-step";
import { agentPolicy, planRetry, type AgentPolicy, type FailureConfig, type Retry } from "./failure-policy";

/** What an agent step needs from the running workflow: the failure settings and the workflow deadline. */
export interface AttemptRuntime {
  config: FailureConfig;
  deadline: AbortSignal;
}

export interface AgentRun {
  id: string;
  executionId: string;
  agentId: string;
  attempt: number;
}

/** Stands in for the missing error of an attempt an earlier run of the node never finished. */
const UNFINISHED: AgentError = { code: "INTERRUPTED_BY_RESTART", message: "The attempt never finished", retryable: true };

/**
 * Runs an agent under its retry policy, one persisted attempt at a time. A completed attempt is reused without
 * invoking the agent (ADR 0002). Otherwise attempts continue from the next attempt number, and attempts an earlier
 * run of the node already made count towards the budget. Every attempt is its own `agent_runs` row; a failed one
 * keeps its error and is never overwritten. Returns the completed attempt or the last failed one.
 */
export async function runAttempts<Input, Output>(options: {
  pool: pg.Pool;
  execution: { id: string; caseId: string };
  agent: Agent<Input, Output>;
  input: Input;
  schemaVersion: string;
  runtime: AttemptRuntime;
  startedEvent?: WorkflowEventType;
  accept: (result: unknown) => Accepted<Output>;
  complete: (
    run: AgentRun,
    accepted: { output: Output; model?: string },
    durationMs: number,
    tokenUsage: TokenUsage | null,
  ) => Promise<void>;
}): Promise<AgentRunRef> {
  const { pool, execution, agent, runtime } = options;
  const policy = agentPolicy(runtime.config, agent.id);

  const history = await listAgentAttempts(pool, execution.id, agent.id);
  const completed = history.find((attempt) => attempt.status === "completed");
  if (completed) return { agentRunId: completed.id, status: "completed" };

  const failures = history.map((attempt) => attempt.error ?? UNFINISHED);
  let last: AgentRunRef | undefined = history.length
    ? { agentRunId: history.at(-1)!.id, status: terminalStatus(history.at(-1)!.status) }
    : undefined;
  let next: Retry | null = failures.length ? planRetry(failures, policy, runtime.config) : { delayMs: 0 };

  while (next) {
    if (next.delayMs > 0) await runtime.config.sleep(next.delayMs, runtime.deadline);
    // Never start a retry after the deadline; the workflow ends the execution instead.
    if (last && runtime.deadline.aborted) break;

    const started = await startAgentRun(pool, {
      executionId: execution.id,
      agentId: agent.id,
      agentVersion: agent.version,
      promptVersion: agent.promptVersion,
      schemaVersion: options.schemaVersion,
      input: options.input,
      ...(last
        ? {
            startedEvent: "agent_retry_started",
            eventPayload: { retryOf: last.agentRunId, previousErrorCode: failures.at(-1)!.code, delayMs: next.delayMs },
          }
        : { startedEvent: options.startedEvent }),
    });
    const run: AgentRun = { id: started.id, executionId: execution.id, agentId: agent.id, attempt: started.attempt };

    const { accepted, durationMs, tokenUsage } = await invokeAttempt(options, policy, run.attempt, next.repairOf);
    if (accepted.ok) {
      await options.complete(run, accepted, durationMs, tokenUsage);
      return { agentRunId: run.id, status: "completed" };
    }
    failures.push(accepted.error);
    next = planRetry(failures, policy, runtime.config);
    const status = accepted.error.code === "TIMEOUT" ? "timed_out" : "failed";
    await failAgentRun(pool, run, accepted.error, durationMs, { status, willRetry: next !== null, tokenUsage });
    last = { agentRunId: run.id, status };
  }
  return last!;
}

function terminalStatus(status: AgentStatus): AgentStatus {
  return status === "timed_out" ? status : "failed";
}

/**
 * Invokes the agent once with a signal that aborts at the attempt timeout or the workflow deadline. The agent is
 * raced against that signal, so an agent that ignores it still cannot hold the workflow; its late result is dropped.
 * Token usage is read from any returned result, including one that fails validation, because its tokens were spent.
 */
async function invokeAttempt<Input, Output>(
  options: {
    execution: { id: string; caseId: string };
    agent: Agent<Input, Output>;
    input: Input;
    runtime: AttemptRuntime;
    accept: (result: unknown) => Accepted<Output>;
  },
  policy: AgentPolicy,
  attempt: number,
  repairOf: AgentError | undefined,
): Promise<{ accepted: Accepted<Output>; durationMs: number; tokenUsage: TokenUsage | null }> {
  const { deadline } = options.runtime;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), policy.timeoutMs);
  const signal = AbortSignal.any([timeout.signal, deadline]);
  const startedAt = performance.now();
  let accepted: Accepted<Output>;
  let tokenUsage: TokenUsage | null = null;
  try {
    const result = await Promise.race([
      options.agent.run(options.input, {
        executionId: options.execution.id,
        caseId: options.execution.caseId,
        attempt,
        signal,
        repairOf,
      }),
      rejectOnAbort(signal),
    ]);
    tokenUsage = TokenUsageSchema.safeParse((result as { tokenUsage?: unknown } | undefined)?.tokenUsage).data ?? null;
    accepted = options.accept(result);
  } catch (error) {
    accepted = { ok: false, error: thrownError(error, { deadline, timedOut: timeout.signal.aborted, policy }) };
  } finally {
    clearTimeout(timer);
  }
  return { accepted, durationMs: Math.round(performance.now() - startedAt), tokenUsage };
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** Classifies a thrown error by which signal fired, not by its message. Anything else is an internal error. */
function thrownError(error: unknown, why: { deadline: AbortSignal; timedOut: boolean; policy: AgentPolicy }): AgentError {
  if (why.deadline.aborted) {
    return { code: "WORKFLOW_DEADLINE_EXCEEDED", message: "The workflow deadline passed during this attempt", retryable: false };
  }
  if (why.timedOut) {
    return { code: "TIMEOUT", message: `No result within ${why.policy.timeoutMs} ms`, retryable: why.policy.retryOnTimeout };
  }
  return { code: "AGENT_EXCEPTION", message: (error as Error)?.message || "Agent threw", retryable: false };
}
