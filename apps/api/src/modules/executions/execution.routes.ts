import {
  ApprovalEventSchema,
  CaseDetailSchema,
  CaseExecutionListResponseSchema,
  ExecutionSummarySchema,
  FindingListResponseSchema,
  StartExecutionRequestSchema,
  StartExecutionResponseSchema,
  SubmitReviewRequestSchema,
  WorkflowEventListResponseSchema,
} from "@onboarding/contracts";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { findCase } from "../cases/case.repository";
import type { ReviewWorkflow } from "../orchestration/review-workflow";
import { streamEvents, type StreamTimings } from "./event-stream";
import {
  createExecutionOnce,
  findExecution,
  findExecutionStatus,
  listCaseExecutions,
  listEventsAfter,
  listFindings,
  recordReviewDecision,
} from "./execution.repository";

const CaseParamsSchema = z.object({ caseId: z.uuid() });
const ExecutionParamsSchema = z.object({ executionId: z.uuid() });
const SequenceSchema = z.coerce.number().int().nonnegative();
const EventsQuerySchema = z.object({ after: SequenceSchema.default(0) });
const IdempotencyKeySchema = z.string().trim().min(1).max(200).optional();

const REVIEW_REJECTIONS = {
  not_found: { code: 404, error: "Execution not found" },
  already_decided: { code: 409, error: "A review decision is already recorded for this execution" },
  not_waiting_for_review: { code: 409, error: "Execution is not waiting for review" },
} as const;

export function registerExecutionRoutes(
  app: FastifyInstance,
  pool: pg.Pool,
  workflow: ReviewWorkflow,
  streamTimings: StreamTimings,
) {
  // Open streams never end on their own while a review waits, so close them before the server stops.
  const openStreams = new Set<{ close: () => void }>();
  app.addHook("preClose", async () => {
    for (const stream of openStreams) stream.close();
  });

  app.post("/api/cases/:caseId/executions", async (request, reply) => {
    const params = CaseParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "caseId must be a UUID" });
    const body = StartExecutionRequestSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: z.prettifyError(body.error) });
    const key = IdempotencyKeySchema.safeParse(request.headers["idempotency-key"]);
    if (!key.success) return reply.code(400).send({ error: "Idempotency-Key must be 1 to 200 characters" });

    const found = await findCase(pool, params.data.caseId);
    if (!found) return reply.code(404).send({ error: "Case not found" });

    // A repeated key returns the execution it already started and never starts a second workflow.
    const execution = await createExecutionOnce(pool, CaseDetailSchema.parse(found), body.data.autonomyMode, key.data ?? null);
    if (!execution.created) {
      if (execution.autonomyMode !== body.data.autonomyMode) {
        return reply.code(422).send({ error: "This Idempotency-Key was already used to start a review with a different autonomy mode" });
      }
      return reply.code(200).send(StartExecutionResponseSchema.parse({ executionId: execution.executionId }));
    }
    void workflow.run(execution.executionId);
    return reply.code(202).send(StartExecutionResponseSchema.parse({ executionId: execution.executionId }));
  });

  app.get("/api/cases/:caseId/executions", async (request, reply) => {
    const params = CaseParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "caseId must be a UUID" });
    if (!(await findCase(pool, params.data.caseId))) return reply.code(404).send({ error: "Case not found" });
    return CaseExecutionListResponseSchema.parse(await listCaseExecutions(pool, params.data.caseId));
  });

  app.get("/api/executions/:executionId", async (request, reply) => {
    const params = ExecutionParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "executionId must be a UUID" });
    const execution = await findExecution(pool, params.data.executionId);
    if (!execution) return reply.code(404).send({ error: "Execution not found" });
    return ExecutionSummarySchema.parse(execution);
  });

  app.get("/api/executions/:executionId/findings", async (request, reply) => {
    const params = ExecutionParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "executionId must be a UUID" });
    if (!(await findExecution(pool, params.data.executionId))) return reply.code(404).send({ error: "Execution not found" });
    return FindingListResponseSchema.parse(await listFindings(pool, params.data.executionId));
  });

  app.get("/api/executions/:executionId/events", async (request, reply) => {
    const params = ExecutionParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "executionId must be a UUID" });
    const query = EventsQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "after must be a non-negative integer" });
    if (!(await findExecutionStatus(pool, params.data.executionId))) return reply.code(404).send({ error: "Execution not found" });
    return WorkflowEventListResponseSchema.parse(await listEventsAfter(pool, params.data.executionId, query.data.after));
  });

  app.get("/api/executions/:executionId/stream", async (request, reply) => {
    const params = ExecutionParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "executionId must be a UUID" });
    // A reconnecting EventSource sends `Last-Event-ID` while its URL still carries the original `after`; the header is newer.
    const lastEventId = request.headers["last-event-id"];
    const after = EventsQuerySchema.safeParse(typeof lastEventId === "string" ? { after: lastEventId } : request.query);
    if (!after.success) return reply.code(400).send({ error: "Last-Event-ID and after must be non-negative integers" });
    if (!(await findExecutionStatus(pool, params.data.executionId))) return reply.code(404).send({ error: "Execution not found" });

    reply.hijack();
    const stream = streamEvents(pool, params.data.executionId, after.data.after, reply.raw, streamTimings);
    openStreams.add(stream);
    reply.raw.on("close", () => openStreams.delete(stream));
  });

  app.post("/api/executions/:executionId/review", async (request, reply) => {
    const params = ExecutionParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "executionId must be a UUID" });
    const body = SubmitReviewRequestSchema.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: z.prettifyError(body.error) });

    // Once the pending interrupt is saved it stays until a decision resumes it, so checking before recording is enough.
    const status = await findExecutionStatus(pool, params.data.executionId);
    if (status === "waiting_for_review" && !(await workflow.isPausedForReview(params.data.executionId))) {
      return reply.code(409).send({ error: "The review pause is still being saved. Try again in a moment." });
    }
    const result = await recordReviewDecision(pool, params.data.executionId, body.data);
    if ("rejected" in result) {
      const { code, error } = REVIEW_REJECTIONS[result.rejected];
      return reply.code(code).send({ error });
    }
    // The decision is committed before resuming, so a crash while resuming still leaves it on record.
    await workflow.resume(params.data.executionId, { approvalEventId: result.recorded.id, action: result.recorded.action });
    return reply.code(201).send(ApprovalEventSchema.parse(result.recorded));
  });
}
