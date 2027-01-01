import { agentResultSchema, type CaseDetail } from "@onboarding/contracts";
import { describe, expect, it } from "vitest";
import { identityConsistencyAgent } from "../src/modules/agents/identity/identity-consistency.agent";
import { buildIdentityConsistencyInput } from "../src/modules/agents/identity/identity-consistency.input";
import { IdentityConsistencyOutputSchema } from "../src/modules/agents/identity/identity-consistency.schema";
import { evidenceResolves } from "../src/modules/orchestration/evidence";
import { agentContext, snapshotOf } from "./snapshot";

async function review(snapshot: CaseDetail) {
  const result = await identityConsistencyAgent.run(buildIdentityConsistencyInput(snapshot), agentContext);
  const parsed = agentResultSchema(IdentityConsistencyOutputSchema).parse(result);
  if (parsed.status !== "completed") throw new Error("Expected a completed result");
  for (const finding of parsed.output.findings) {
    for (const reference of finding.evidenceReferences) expect(evidenceResolves(snapshot, reference)).toBe(true);
  }
  return parsed.output.findings;
}

describe("buildIdentityConsistencyInput", () => {
  it("passes only the identity attributes the comparisons use", () => {
    const input = buildIdentityConsistencyInput(snapshotOf("SYN-0003"));

    expect(input).toStrictEqual({
      application: {
        fullName: "Synthetic Applicant Charlie",
        dateOfBirth: "1978-12-20",
        documentType: "driving_licence",
        documentNumber: "SYN-D-000003",
        line1: "7 Placeholder Avenue",
        postalCode: "ZZ3 3ZZ",
      },
      documents: [
        {
          id: "d0000000-0000-4000-8000-000000000004",
          documentType: "driving_licence",
          extractedFields: { fullName: "Synthetic Applicant Charlie", dateOfBirth: "1978-12-02", documentNumber: "SYN-D-000003" },
        },
        { id: "d0000000-0000-4000-8000-000000000005", documentType: "bank_statement", extractedFields: {} },
      ],
    });
  });

  it("drops extracted fields it does not compare", () => {
    const snapshot = snapshotOf("SYN-0001");
    snapshot.documents[0]!.metadata.extractedFields.nationality = "ZZ";
    expect(buildIdentityConsistencyInput(snapshot).documents[0]!.extractedFields).not.toHaveProperty("nationality");
  });

  it("is deterministic", () => {
    const snapshot = snapshotOf("SYN-0004");
    expect(buildIdentityConsistencyInput(snapshot)).toStrictEqual(buildIdentityConsistencyInput(snapshot));
  });
});

describe("identityConsistencyAgent", () => {
  it("reports nothing when every attribute matches", async () => {
    expect(await review(snapshotOf("SYN-0001"))).toEqual([]);
  });

  it("ignores differences in case, accents, punctuation, and spacing", async () => {
    const snapshot = snapshotOf("SYN-0001");
    Object.assign(snapshot.documents[0]!.metadata.extractedFields, { fullName: "  SYNTHÉTIC applicant-alpha ", documentNumber: "syn p 000001" });
    Object.assign(snapshot.documents[1]!.metadata.extractedFields, { line1: "1 example street.", postalCode: "zz11zz" });
    expect(await review(snapshot)).toEqual([]);
  });

  it("reports a name and document number mismatch without calling it fraud", async () => {
    const findings = await review(snapshotOf("SYN-0004"));
    expect(findings.map((f) => [f.code, f.severity])).toEqual([
      ["NAME_MISMATCH", "high"],
      ["DOCUMENT_NUMBER_MISMATCH", "high"],
    ]);
    expect(findings[0]!.evidenceReferences).toEqual([
      { sourceId: "case", field: "customerProfile.fullName", observedValue: "Synthetic Applicant Delta" },
      { sourceId: "d0000000-0000-4000-8000-000000000006", field: "metadata.extractedFields.fullName", observedValue: "Synthetic Applicant Dalta" },
    ]);
    for (const finding of findings) expect(finding.description).toContain("not on its own evidence of fraud");
  });

  it("reports a date of birth mismatch", async () => {
    const findings = await review(snapshotOf("SYN-0003"));
    expect(findings).toEqual([
      expect.objectContaining({
        code: "DATE_OF_BIRTH_MISMATCH",
        evidenceReferences: [
          { sourceId: "case", field: "customerProfile.dateOfBirth", observedValue: "1978-12-20" },
          { sourceId: "d0000000-0000-4000-8000-000000000004", field: "metadata.extractedFields.dateOfBirth", observedValue: "1978-12-02" },
        ],
      }),
    ]);
  });

  it("reports an address that differs on the proof of address", async () => {
    const snapshot = snapshotOf("SYN-0001");
    snapshot.documents[1]!.metadata.extractedFields.postalCode = "ZZ9 9ZZ";
    expect((await review(snapshot)).map((f) => [f.code, f.severity])).toEqual([["ADDRESS_MISMATCH", "medium"]]);
  });

  it("compares the document number only on the declared identity document", async () => {
    const snapshot = snapshotOf("SYN-0001");
    snapshot.documents[1]!.metadata.extractedFields.documentNumber = "SOMETHING-ELSE";
    expect(await review(snapshot)).toEqual([]);
  });

  describe("missing input", () => {
    it("does not invent a mismatch for absent or blank fields", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.documents[0]!.metadata.extractedFields = { fullName: " ", dateOfBirth: "1990-04-12" };
      expect(await review(snapshot)).toEqual([]);
    });

    it("reports that name and date of birth are not corroborated when no document provides them", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.documents = [];
      expect((await review(snapshot)).map((f) => [f.code, f.evidenceReferences[0]!.field])).toEqual([
        ["IDENTITY_NOT_CORROBORATED", "customerProfile.fullName"],
        ["IDENTITY_NOT_CORROBORATED", "customerProfile.dateOfBirth"],
      ]);
    });
  });

  describe("ambiguous input", () => {
    it("reports a date of birth it cannot read reliably instead of calling it a mismatch", async () => {
      const snapshot = snapshotOf("SYN-0001");
      snapshot.documents[0]!.metadata.extractedFields.dateOfBirth = "04/12/1990";
      expect((await review(snapshot)).map((f) => [f.code, f.severity])).toEqual([["IDENTITY_VALUE_AMBIGUOUS", "low"]]);
    });

    it("reports a missing middle name or reordered name as a partial match", async () => {
      for (const name of ["Synthetic Alpha", "Alpha Synthetic Applicant", "Synthetic Applicant Middle Alpha"]) {
        const snapshot = snapshotOf("SYN-0001");
        snapshot.documents[0]!.metadata.extractedFields.fullName = name;
        expect((await review(snapshot)).map((f) => [f.code, f.severity])).toEqual([["NAME_PARTIAL_MATCH", "low"]]);
      }
    });
  });
});
