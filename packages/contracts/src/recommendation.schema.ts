import { z } from "zod";

/** A proposed outcome only; nothing is approved or rejected by recording it. */
export const RecommendationOutcomeSchema = z.enum(["approve", "reject", "manual_review"]);

/** Model identifier recorded when no language model is configured and the deterministic stub wrote the rationale. */
export const STUB_MODEL_ID = "stub-deterministic";

/** The accepted recommendation for an execution, as stored in `decisions`. */
export const RecommendationSchema = z.object({
  id: z.uuid(),
  agentRunId: z.uuid(),
  outcome: RecommendationOutcomeSchema,
  rationale: z.string().min(1),
  unresolvedIssues: z.array(z.string()),
  citedFindingIds: z.array(z.uuid()),
  model: z.string().nullable(),
  promptVersion: z.string().min(1),
  schemaVersion: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export type RecommendationOutcome = z.infer<typeof RecommendationOutcomeSchema>;
export type Recommendation = z.infer<typeof RecommendationSchema>;
