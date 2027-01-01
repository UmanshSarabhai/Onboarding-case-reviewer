import { z } from "zod";

export const WorkflowEventTypeSchema = z.enum([
  "execution_started",
  "agent_queued",
  "agent_started",
  "agent_completed",
  "agent_failed",
  "agent_retry_started",
  "findings_aggregated",
  "recommendation_started",
  "recommendation_completed",
  "policy_evaluated",
  "human_review_required",
  "human_decision_recorded",
  "execution_completed",
  "execution_failed",
  "execution_blocked",
  "execution_interrupted",
]);

export const WorkflowEventSchema = z.object({
  id: z.uuid(),
  executionId: z.uuid(),
  sequenceNumber: z.number().int().positive(),
  type: WorkflowEventTypeSchema,
  timestamp: z.iso.datetime(),
  agentId: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
});

export const WorkflowEventListResponseSchema = z.array(WorkflowEventSchema);

export type WorkflowEventType = z.infer<typeof WorkflowEventTypeSchema>;
export type WorkflowEvent = z.infer<typeof WorkflowEventSchema>;
