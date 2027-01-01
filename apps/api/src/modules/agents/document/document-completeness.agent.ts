import type { Agent } from "../agent";
import {
  DOCUMENT_COMPLETENESS_AGENT_ID,
  DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
  type DocumentCompletenessInput,
  type DocumentCompletenessOutput,
} from "./document-completeness.schema";

type DocumentType = DocumentCompletenessInput["documents"][number]["documentType"];

const IDENTITY_FIELDS = ["fullName", "dateOfBirth", "documentNumber"];

const MANDATORY_FIELDS: Record<DocumentType, string[]> = {
  passport: IDENTITY_FIELDS,
  national_id: IDENTITY_FIELDS,
  driving_licence: IDENTITY_FIELDS,
  proof_of_address: ["fullName", "line1", "postalCode"],
  payslip: ["fullName"],
  bank_statement: ["fullName"],
};

/** Evidence paths mirror the case snapshot, so the supervisor can resolve them. */
function checkDocuments(input: DocumentCompletenessInput): DocumentCompletenessOutput["findings"] {
  const findings: DocumentCompletenessOutput["findings"] = [];
  const presentTypes = input.documents.map((doc) => doc.documentType);

  for (const required of input.requiredDocumentTypes) {
    if (presentTypes.includes(required)) continue;
    findings.push({
      code: "REQUIRED_DOCUMENT_MISSING",
      severity: "high",
      description: `Required document "${required}" is not among the supporting documents.`,
      evidenceReferences: [{ sourceId: "case", field: "documents", observedValue: presentTypes.join(", ") || "none" }],
    });
  }

  for (const doc of input.documents) {
    const { expiryDate, extractedFields } = doc.metadata;
    if (expiryDate && expiryDate < input.referenceDate) {
      findings.push({
        code: "DOCUMENT_EXPIRED",
        severity: "high",
        description: `The ${doc.documentType} expired on ${expiryDate}, before the reference date ${input.referenceDate}.`,
        evidenceReferences: [{ sourceId: doc.id, field: "metadata.expiryDate", observedValue: expiryDate }],
      });
    }
    for (const field of MANDATORY_FIELDS[doc.documentType]) {
      const value = extractedFields[field];
      if (value?.trim()) continue;
      findings.push({
        code: "MANDATORY_FIELD_EMPTY",
        severity: "medium",
        description: `The ${doc.documentType} has no value for mandatory field "${field}".`,
        evidenceReferences: [
          value === undefined
            ? { sourceId: doc.id, field: "metadata.extractedFields" }
            : { sourceId: doc.id, field: `metadata.extractedFields.${field}`, observedValue: value },
        ],
      });
    }
  }
  return findings;
}

/** Deterministic checks only; no model is involved. */
export const documentCompletenessAgent: Agent<DocumentCompletenessInput, DocumentCompletenessOutput> = {
  id: DOCUMENT_COMPLETENESS_AGENT_ID,
  version: "1.0.0",
  promptVersion: "n/a",
  async run(input, context) {
    const started = performance.now();
    const findings = checkDocuments(input);
    return {
      agentId: DOCUMENT_COMPLETENESS_AGENT_ID,
      executionId: context.executionId,
      status: "completed",
      output: { referenceDate: input.referenceDate, findings },
      durationMs: Math.round(performance.now() - started),
      promptVersion: "n/a",
      schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
    };
  },
};
