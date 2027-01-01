import { z } from "zod";

export const FindingSeveritySchema = z.enum(["low", "medium", "high"]);

/** Points at a field in an execution's case snapshot: `sourceId` is `"case"` or a document ID, `field` a dot path within it. */
export const EvidenceReferenceSchema = z.object({
  sourceId: z.string().min(1),
  field: z.string().min(1),
  observedValue: z.string().optional(),
});

/** A finding as an agent reports it. The supervisor assigns its identity when it accepts it. */
export const AgentFindingSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  severity: FindingSeveritySchema,
  evidenceReferences: z.array(EvidenceReferenceSchema).min(1),
});

export const FindingSchema = AgentFindingSchema.extend({
  id: z.uuid(),
  executionId: z.uuid(),
  agentRunId: z.uuid(),
  agentId: z.string().min(1),
});

export const FindingListResponseSchema = z.array(FindingSchema);

export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;
export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;
export type AgentFinding = z.infer<typeof AgentFindingSchema>;
export type Finding = z.infer<typeof FindingSchema>;
