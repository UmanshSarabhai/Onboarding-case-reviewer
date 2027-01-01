import type { Agent } from "../agent";
import {
  IDENTITY_CONSISTENCY_AGENT_ID,
  IDENTITY_CONSISTENCY_SCHEMA_VERSION,
  type ComparedField,
  type IdentityConsistencyInput,
  type IdentityConsistencyOutput,
} from "./identity-consistency.schema";

type Finding = IdentityConsistencyOutput["findings"][number];
type InputDocument = IdentityConsistencyInput["documents"][number];

/** Where each compared attribute lives in the case snapshot, so evidence resolves. */
const APPLICATION_PATHS: Record<ComparedField, string> = {
  fullName: "customerProfile.fullName",
  dateOfBirth: "customerProfile.dateOfBirth",
  documentNumber: "identity.documentNumber",
  line1: "address.line1",
  postalCode: "address.postalCode",
};

const NOT_FRAUD = "It may be a data-entry or extraction error and is not on its own evidence of fraud.";

/** Case, accents, punctuation, and spacing do not count as differences. */
function words(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Identifiers and postcodes compare on letters and digits only. */
function compact(value: string): string {
  return value.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

/** A name whose words are a subset of the other's (missing middle name, reordering) is ambiguous, not a mismatch. */
function compareNames(a: string, b: string): "match" | "partial" | "mismatch" {
  const [x, y] = [words(a), words(b)];
  if (x === y) return "match";
  const [xs, ys] = [new Set(x.split(" ")), new Set(y.split(" "))];
  const within = (s: Set<string>, t: Set<string>) => [...s].every((word) => t.has(word));
  return within(xs, ys) || within(ys, xs) ? "partial" : "mismatch";
}

function checkIdentity(input: IdentityConsistencyInput): Finding[] {
  const { application } = input;
  const findings: Finding[] = [];
  const report = (code: Finding["code"], severity: Finding["severity"], description: string, doc: InputDocument, field: ComparedField) =>
    findings.push({
      code,
      severity,
      description,
      evidenceReferences: [
        { sourceId: "case", field: APPLICATION_PATHS[field], observedValue: application[field] },
        { sourceId: doc.id, field: `metadata.extractedFields.${field}`, observedValue: doc.extractedFields[field] },
      ],
    });

  // Absent or blank values are not compared; the Document Completeness Agent reports them.
  for (const doc of input.documents) {
    const value = (field: ComparedField) => doc.extractedFields[field]?.trim() || undefined;

    const name = value("fullName");
    const nameOutcome = name && compareNames(application.fullName, name);
    if (nameOutcome === "mismatch") {
      report("NAME_MISMATCH", "high", `The name on the ${doc.documentType} differs from the application. ${NOT_FRAUD}`, doc, "fullName");
    } else if (nameOutcome === "partial") {
      report(
        "NAME_PARTIAL_MATCH",
        "low",
        `The name on the ${doc.documentType} only partly matches the application (missing or reordered words); it needs interpretation.`,
        doc,
        "fullName",
      );
    }

    const dateOfBirth = value("dateOfBirth");
    if (dateOfBirth && !isIsoDate(dateOfBirth)) {
      report(
        "IDENTITY_VALUE_AMBIGUOUS",
        "low",
        `The date of birth on the ${doc.documentType} is not in YYYY-MM-DD form, so it cannot be compared reliably.`,
        doc,
        "dateOfBirth",
      );
    } else if (dateOfBirth && dateOfBirth !== application.dateOfBirth) {
      report("DATE_OF_BIRTH_MISMATCH", "high", `The date of birth on the ${doc.documentType} differs from the application. ${NOT_FRAUD}`, doc, "dateOfBirth");
    }

    const documentNumber = value("documentNumber");
    if (doc.documentType === application.documentType && documentNumber && compact(documentNumber) !== compact(application.documentNumber)) {
      report(
        "DOCUMENT_NUMBER_MISMATCH",
        "high",
        `The document number on the ${doc.documentType} differs from the declared identity document. ${NOT_FRAUD}`,
        doc,
        "documentNumber",
      );
    }

    if (doc.documentType !== "proof_of_address") continue;
    const line1 = value("line1");
    if (line1 && words(line1) !== words(application.line1)) {
      report("ADDRESS_MISMATCH", "medium", `The address line on the proof of address differs from the application. It may have an innocent explanation, such as a recent move.`, doc, "line1");
    }
    const postalCode = value("postalCode");
    if (postalCode && compact(postalCode) !== compact(application.postalCode)) {
      report("ADDRESS_MISMATCH", "medium", `The postcode on the proof of address differs from the application. It may have an innocent explanation, such as a recent move.`, doc, "postalCode");
    }
  }

  for (const field of ["fullName", "dateOfBirth"] as const) {
    if (input.documents.some((doc) => doc.extractedFields[field]?.trim())) continue;
    findings.push({
      code: "IDENTITY_NOT_CORROBORATED",
      severity: "medium",
      description: `No supporting document provides a ${field} to compare with the application.`,
      evidenceReferences: [
        { sourceId: "case", field: APPLICATION_PATHS[field], observedValue: application[field] },
        { sourceId: "case", field: "documents" },
      ],
    });
  }
  return findings;
}

/** Deterministic, normalised comparisons only; no model is involved. */
export const identityConsistencyAgent: Agent<IdentityConsistencyInput, IdentityConsistencyOutput> = {
  id: IDENTITY_CONSISTENCY_AGENT_ID,
  version: "1.0.0",
  promptVersion: "n/a",
  async run(input, context) {
    const started = performance.now();
    const findings = checkIdentity(input);
    return {
      agentId: IDENTITY_CONSISTENCY_AGENT_ID,
      executionId: context.executionId,
      status: "completed",
      output: { findings },
      durationMs: Math.round(performance.now() - started),
      promptVersion: "n/a",
      schemaVersion: IDENTITY_CONSISTENCY_SCHEMA_VERSION,
    };
  },
};
