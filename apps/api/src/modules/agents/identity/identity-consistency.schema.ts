import { AgentFindingSchema, type Document, type Identity } from "@onboarding/contracts";
import { z } from "zod";

export const IDENTITY_CONSISTENCY_AGENT_ID = "identity_consistency";
export const IDENTITY_CONSISTENCY_SCHEMA_VERSION = "identity_consistency.output.v1";

/** Extracted document fields the identity checks compare. */
export const COMPARED_FIELDS = ["fullName", "dateOfBirth", "documentNumber", "line1", "postalCode"] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];

/** Input contract v1: the application's identity attributes and the matching extracted fields of each document. */
export interface IdentityConsistencyInput {
  application: {
    fullName: string;
    dateOfBirth: string;
    documentType: Identity["documentType"];
    documentNumber: string;
    line1: string;
    postalCode: string;
  };
  documents: {
    id: string;
    documentType: Document["documentType"];
    extractedFields: Partial<Record<ComparedField, string>>;
  }[];
}

export const IdentityConsistencyOutputSchema = z.object({
  findings: z.array(
    AgentFindingSchema.extend({
      code: z.enum([
        "NAME_MISMATCH",
        "NAME_PARTIAL_MATCH",
        "DATE_OF_BIRTH_MISMATCH",
        "DOCUMENT_NUMBER_MISMATCH",
        "ADDRESS_MISMATCH",
        "IDENTITY_VALUE_AMBIGUOUS",
        "IDENTITY_NOT_CORROBORATED",
      ]),
    }),
  ),
});

export type IdentityConsistencyOutput = z.infer<typeof IdentityConsistencyOutputSchema>;
