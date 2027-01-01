import Fastify from "fastify";
import type pg from "pg";
import { registerCaseRoutes } from "./modules/cases/case.routes";
import { DEFAULT_STREAM_TIMINGS, type StreamTimings } from "./modules/executions/event-stream";
import { registerExecutionRoutes } from "./modules/executions/execution.routes";
import { createReviewWorkflow, type ReviewAgents, type ReviewWorkflow } from "./modules/orchestration/review-workflow";

export function buildApp(
  pool: pg.Pool,
  options: {
    logger?: boolean;
    agents?: Partial<ReviewAgents>;
    workflow?: ReviewWorkflow;
    streamTimings?: Partial<StreamTimings>;
  } = {},
) {
  const app = Fastify({ logger: options.logger ?? false });
  registerCaseRoutes(app, pool);
  registerExecutionRoutes(app, pool, options.workflow ?? createReviewWorkflow(pool, options.agents), {
    ...DEFAULT_STREAM_TIMINGS,
    ...options.streamTimings,
  });
  return app;
}
