import { AgentFindingSchema, type Document } from "@onboarding/contracts";
import { z } from "zod";

export const DOCUMENT_COMPLETENESS_AGENT_ID = "document_completeness";
export const DOCUMENT_COMPLETENESS_SCHEMA_VERSION = "document_completeness.output.v1";

/** Input contract v1: only the document data the checks need. */
export interface DocumentCompletenessInput {
  referenceDate: string;
  requiredDocumentTypes: Document["documentType"][];
  documents: {
    id: string;
    documentType: Document["documentType"];
    metadata: { expiryDate?: string; extractedFields: Record<string, string> };
  }[];
}

export const DocumentCompletenessOutputSchema = z.object({
  referenceDate: z.iso.date(),
  findings: z.array(
    AgentFindingSchema.extend({
      code: z.enum(["REQUIRED_DOCUMENT_MISSING", "DOCUMENT_EXPIRED", "MANDATORY_FIELD_EMPTY"]),
    }),
  ),
});

export type DocumentCompletenessOutput = z.infer<typeof DocumentCompletenessOutputSchema>;
