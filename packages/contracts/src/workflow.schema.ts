import { z } from "zod";
import { AgentErrorSchema, AgentStatusSchema, TokenUsageSchema } from "./agent.schema";
import { PolicyRecordSchema } from "./policy.schema";
import { RecommendationOutcomeSchema, RecommendationSchema } from "./recommendation.schema";
import { ApprovalEventSchema, ReviewActionSchema } from "./review.schema";

export const WorkflowStatusSchema = z.enum([
  "initialising",
  "running",
  "waiting_for_review",
  "completed",
  "completed_with_manual_review",
  "failed",
  "blocked",
  "cancelled",
  "interrupted",
]);

export const AutonomyModeSchema = z.enum(["human_approval_required", "human_review_on_exception"]);

export const StartExecutionRequestSchema = z.object({ autonomyMode: AutonomyModeSchema });

export const StartExecutionResponseSchema = z.object({ executionId: z.uuid() });

export const AgentRunSummarySchema = z.object({
  id: z.uuid(),
  agentId: z.string().min(1),
  attempt: z.number().int().positive(),
  status: AgentStatusSchema,
  agentVersion: z.string().min(1),
  promptVersion: z.string().min(1),
  schemaVersion: z.string().min(1),
  model: z.string().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  tokenUsage: TokenUsageSchema.nullable(),
  error: AgentErrorSchema.nullable(),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const ExecutionMetricsSchema = z.object({
  /** From the start request until the run paused for human review or ended; null while it is still running. */
  latencyMs: z.number().int().nonnegative().nullable(),
  /** Agent attempts after the first, across all agents. */
  retryCount: z.number().int().nonnegative(),
  /** Summed over attempts that reported usage; null when none did, as with deterministic agents and the stub. */
  tokenUsage: TokenUsageSchema.nullable(),
});

/** Why an execution ended `failed` or `interrupted`, from its `execution_failed` or `execution_interrupted` event. */
export const ExecutionFailureSchema = z.object({
  reason: z.enum(["WORKFLOW_DEADLINE_EXCEEDED", "WORKFLOW_ERROR", "INTERRUPTED_BY_RESTART"]),
  message: z.string(),
});

export const ExecutionSummarySchema = z.object({
  id: z.uuid(),
  caseId: z.uuid(),
  caseReference: z.string().min(1),
  autonomyMode: AutonomyModeSchema,
  status: WorkflowStatusSchema,
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  failure: ExecutionFailureSchema.nullable(),
  metrics: ExecutionMetricsSchema,
  agentRuns: z.array(AgentRunSummarySchema),
  recommendation: RecommendationSchema.nullable(),
  policyEvaluation: PolicyRecordSchema.nullable(),
  reviewDecision: ApprovalEventSchema.nullable(),
});

/** One past execution of a case, as listed on the case page. */
export const CaseExecutionSchema = z.object({
  id: z.uuid(),
  autonomyMode: AutonomyModeSchema,
  status: WorkflowStatusSchema,
  recommendation: RecommendationOutcomeSchema.nullable(),
  reviewAction: ReviewActionSchema.nullable(),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const CaseExecutionListResponseSchema = z.array(CaseExecutionSchema);

export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;
export type AutonomyMode = z.infer<typeof AutonomyModeSchema>;
export type StartExecutionRequest = z.infer<typeof StartExecutionRequestSchema>;
export type StartExecutionResponse = z.infer<typeof StartExecutionResponseSchema>;
export type AgentRunSummary = z.infer<typeof AgentRunSummarySchema>;
export type ExecutionFailure = z.infer<typeof ExecutionFailureSchema>;
export type ExecutionMetrics = z.infer<typeof ExecutionMetricsSchema>;
export type ExecutionSummary = z.infer<typeof ExecutionSummarySchema>;
export type CaseExecution = z.infer<typeof CaseExecutionSchema>;
