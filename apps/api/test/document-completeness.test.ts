import { agentResultSchema, type CaseDetail } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import { buildDocumentCompletenessInput } from "../src/modules/agents/document/document-completeness.input";
import { DocumentCompletenessOutputSchema } from "../src/modules/agents/document/document-completeness.schema";
import { evidenceResolves } from "../src/modules/orchestration/evidence";
import { seedCases } from "../src/persistence/seed";

const referenceDate = "2027-01-01";
const context = {
  executionId: "e0000000-0000-4000-8000-000000000001",
  caseId: "c0000000-0000-4000-8000-000000000001",
  attempt: 1,
  signal: new AbortController().signal,
};

function snapshotOf(index: number): CaseDetail {
  const seed = seedCases[index]!;
  return {
    ...structuredClone(seed),
    documents: seed.documents.map((doc) => ({ ...structuredClone(doc), caseId: seed.id })),
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

async function review(snapshot: CaseDetail, date = referenceDate) {
  const result = await documentCompletenessAgent.run(buildDocumentCompletenessInput(snapshot, date), context);
  const parsed = agentResultSchema(DocumentCompletenessOutputSchema).parse(result);
  if (parsed.status !== "completed") throw new Error("Expected a completed result");
  return parsed.output.findings;
}

describe("buildDocumentCompletenessInput", () => {
  it("passes only the document fields the checks need", () => {
    const input = buildDocumentCompletenessInput(snapshotOf(2), referenceDate);

    expect(input).toStrictEqual({
      referenceDate,
      requiredDocumentTypes: ["driving_licence", "proof_of_address"],
      documents: [
        {
          id: "d0000000-0000-4000-8000-000000000004",
          documentType: "driving_licence",
          metadata: {
            expiryDate: "2030-03-15",
            extractedFields: { fullName: "Synthetic Applicant Charlie", dateOfBirth: "1978-12-02", documentNumber: "SYN-D-000003" },
          },
        },
        {
          id: "d0000000-0000-4000-8000-000000000005",
          documentType: "bank_statement",
          metadata: { expiryDate: undefined, extractedFields: {} },
        },
      ],
    });
  });

  it("is deterministic", () => {
    const snapshot = snapshotOf(0);
    expect(buildDocumentCompletenessInput(snapshot, referenceDate)).toStrictEqual(
      buildDocumentCompletenessInput(snapshot, referenceDate),
    );
  });
});

describe("documentCompletenessAgent", () => {
  it("reports nothing for a complete, in-date case", async () => {
    expect(await review(snapshotOf(0))).toEqual([]);
  });

  it("reports a missing required document", async () => {
    const findings = await review(snapshotOf(1));
    expect(findings).toEqual([
      expect.objectContaining({
        code: "REQUIRED_DOCUMENT_MISSING",
        severity: "high",
        evidenceReferences: [{ sourceId: "case", field: "documents", observedValue: "national_id" }],
      }),
    ]);
  });

  it("reports an absent mandatory field against the document's extracted fields", async () => {
    const findings = await review(snapshotOf(2));
    expect(findings.map((f) => f.code)).toEqual(["REQUIRED_DOCUMENT_MISSING", "MANDATORY_FIELD_EMPTY"]);
    expect(findings[1]!.evidenceReferences).toEqual([
      { sourceId: "d0000000-0000-4000-8000-000000000005", field: "metadata.extractedFields" },
    ]);
  });

  it("reports a blank mandatory field at its own path", async () => {
    const snapshot = snapshotOf(0);
    snapshot.documents[0]!.metadata.extractedFields.documentNumber = "  ";
    const findings = await review(snapshot);
    expect(findings).toEqual([
      expect.objectContaining({
        code: "MANDATORY_FIELD_EMPTY",
        evidenceReferences: [
          { sourceId: snapshot.documents[0]!.id, field: "metadata.extractedFields.documentNumber", observedValue: "  " },
        ],
      }),
    ]);
  });

  it("reports a document that expired before the reference date, but not one expiring on it", async () => {
    expect(await review(snapshotOf(0), "2031-06-30")).toEqual([]);

    const findings = await review(snapshotOf(0), "2031-07-01");
    expect(findings).toEqual([
      expect.objectContaining({
        code: "DOCUMENT_EXPIRED",
        evidenceReferences: [
          { sourceId: "d0000000-0000-4000-8000-000000000001", field: "metadata.expiryDate", observedValue: "2031-06-30" },
        ],
      }),
    ]);
  });

  it("gives every finding evidence that resolves to a field in the snapshot", async () => {
    for (const [index, date] of [[1, referenceDate], [2, referenceDate], [0, "2032-01-01"]] as const) {
      const snapshot = snapshotOf(index);
      const findings = await review(snapshot, date);
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        expect(finding.evidenceReferences.length).toBeGreaterThan(0);
        for (const reference of finding.evidenceReferences) expect(evidenceResolves(snapshot, reference)).toBe(true);
      }
    }
  });
});

describe("evidenceResolves", () => {
  const snapshot = snapshotOf(0);

  it("resolves case and document paths", () => {
    expect(evidenceResolves(snapshot, { sourceId: "case", field: "identity.documentType" })).toBe(true);
    expect(evidenceResolves(snapshot, { sourceId: snapshot.documents[0]!.id, field: "metadata.extractedFields.fullName" })).toBe(
      true,
    );
  });

  it("rejects unknown sources, missing fields, and paths through values", () => {
    expect(evidenceResolves(snapshot, { sourceId: "d0000000-0000-4000-8000-0000000000ff", field: "metadata" })).toBe(false);
    expect(evidenceResolves(snapshot, { sourceId: "case", field: "identity.taxNumber" })).toBe(false);
    expect(evidenceResolves(snapshot, { sourceId: "case", field: "identity.documentType.length" })).toBe(false);
  });
});
