import { RecommendationOutcomeSchema, type DemoFault, type Document, type FindingSeverity } from "@onboarding/contracts";
import { z } from "zod";

export const RECOMMENDATION_AGENT_ID = "recommendation";
export const RECOMMENDATION_SCHEMA_VERSION = "recommendation.output.v1";

/**
 * Input contract v1: the document types on file and the accepted findings, nothing else from the case.
 * Evidence sources are named by document type rather than ID; `observedValue` is extracted text and untrusted.
 */
export interface RecommendationInput {
  documentsProvided: Document["documentType"][];
  findings: {
    id: string;
    agentId: string;
    code: string;
    severity: FindingSeverity;
    description: string;
    evidence: { source: string; field: string; observedValue?: string }[];
  }[];
  /** Set only for a seeded demo case. It is kept out of the prompt and passed to the provider beside it. */
  demoFault?: DemoFault;
}

/** Finding IDs are plain strings here; the supervisor checks each one against the accepted findings. */
export const RecommendationOutputSchema = z.object({
  outcome: RecommendationOutcomeSchema,
  rationale: z.string().min(1),
  unresolvedIssues: z.array(z.string().min(1)),
  citedFindingIds: z.array(z.string()),
});

export type RecommendationOutput = z.infer<typeof RecommendationOutputSchema>;
