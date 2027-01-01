import type pg from "pg";
import {
  interruptExecution,
  listStaleExecutionIds,
  listUnresumedReviewDecisions,
} from "../executions/execution.repository";
import type { ReviewWorkflow } from "./review-workflow";

/**
 * Runs once at startup, before the server accepts requests (ADR 0003). Workflows run in-process, so an execution left
 * `initialising` or `running` belongs to a process that no longer exists: it becomes `interrupted` and is not resumed.
 * `waiting_for_review` executions keep their checkpoint; one whose decision is already recorded but was never resumed
 * is resumed now, which runs only `human_review` and `finalise` and never an agent.
 *
 * Executions that `workflow` is running are skipped, so this never interrupts its own process's work. It cannot see
 * another process's work: a second API instance starting against the same database would interrupt the first's runs.
 */
export async function recoverExecutions(pool: pg.Pool, workflow: ReviewWorkflow) {
  const ownRuns = new Set(workflow.activeExecutionIds());
  const interrupted: string[] = [];
  for (const executionId of await listStaleExecutionIds(pool)) {
    if (!ownRuns.has(executionId) && (await interruptExecution(pool, executionId))) interrupted.push(executionId);
  }
  const resumed: string[] = [];
  for (const { executionId, approvalEventId, action } of await listUnresumedReviewDecisions(pool)) {
    if (ownRuns.has(executionId)) continue;
    await workflow.resume(executionId, { approvalEventId, action });
    resumed.push(executionId);
  }
  return { interrupted, resumed };
}
