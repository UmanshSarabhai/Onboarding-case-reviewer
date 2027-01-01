import { agentResultSchema, type AgentError, type AgentFinding, type AgentStatus, type CaseDetail } from "@onboarding/contracts";
import type pg from "pg";
import { z } from "zod";
import type { Agent } from "../agents/agent";
import { completeAgentRun } from "../executions/execution.repository";
import { runAttempts, type AttemptRuntime } from "./agent-attempts";
import { evidenceResolves } from "./evidence";

/** What the checkpoint keeps about an agent: its run ID and status, never its output. */
export interface AgentRunRef {
  agentRunId: string;
  status: AgentStatus;
}

export type Accepted<Output> = { ok: true; output: Output; model?: string } | { ok: false; error: AgentError };

/**
 * Runs one analysis agent for an execution under its retry policy: reuses an existing completed run, otherwise
 * records each attempt, invokes the agent, validates its result, and persists the outcome with its event.
 */
export async function runAgentStep<Input, Output extends { findings: AgentFinding[] }>(options: {
  pool: pg.Pool;
  execution: { id: string; caseId: string; caseSnapshot: CaseDetail };
  agent: Agent<Input, Output>;
  input: Input;
  outputSchema: z.ZodType<Output>;
  schemaVersion: string;
  runtime: AttemptRuntime;
}): Promise<AgentRunRef> {
  return runAttempts({
    ...options,
    accept: (result) => acceptResult(result, options),
    complete: (run, accepted, durationMs, tokenUsage) =>
      completeAgentRun(options.pool, run, { output: accepted.output, model: accepted.model, durationMs, tokenUsage }),
  });
}

/** Validates the result envelope and its output schema, and checks it belongs to this agent and execution. */
export function acceptEnvelope<Output>(
  result: unknown,
  expected: { execution: { id: string }; agent: { id: string }; outputSchema: z.ZodType<Output>; schemaVersion: string },
): Accepted<Output> {
  const parsed = agentResultSchema(expected.outputSchema).safeParse(result);
  if (!parsed.success) return invalidOutput(z.prettifyError(parsed.error));
  const envelope = parsed.data;
  if (envelope.agentId !== expected.agent.id || envelope.executionId !== expected.execution.id) {
    return invalidOutput("Result belongs to a different agent or execution");
  }
  if (envelope.schemaVersion !== expected.schemaVersion) {
    return invalidOutput(`Expected schema ${expected.schemaVersion}, got ${envelope.schemaVersion}`);
  }
  if (envelope.status === "failed") return { ok: false, error: envelope.error };
  return { ok: true, output: envelope.output, model: envelope.model };
}

function acceptResult<Output extends { findings: AgentFinding[] }>(
  result: unknown,
  expected: {
    execution: { id: string; caseSnapshot: CaseDetail };
    agent: { id: string };
    outputSchema: z.ZodType<Output>;
    schemaVersion: string;
  },
): Accepted<Output> {
  const accepted = acceptEnvelope(result, expected);
  if (!accepted.ok) return accepted;

  const unresolved = accepted.output.findings
    .flatMap((finding) => finding.evidenceReferences)
    .filter((reference) => !evidenceResolves(expected.execution.caseSnapshot, reference));
  if (unresolved.length) {
    return {
      ok: false,
      error: {
        code: "UNRESOLVED_EVIDENCE",
        message: `Evidence not found in the case snapshot: ${unresolved.map((r) => `${r.sourceId}:${r.field}`).join(", ")}`,
        retryable: true,
      },
    };
  }
  return accepted;
}

function invalidOutput(message: string): Accepted<never> {
  return { ok: false, error: { code: "INVALID_OUTPUT", message, retryable: true } };
}
