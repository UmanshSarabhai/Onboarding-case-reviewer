import { randomUUID } from "node:crypto";
import {
  CaseDetailSchema,
  CaseExecutionListResponseSchema,
  CaseListResponseSchema,
  ExecutionSummarySchema,
  StartExecutionResponseSchema,
  type CaseDetail,
  type CreateCaseRequest,
} from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp } from "../src/app";
import { createExecution } from "../src/modules/executions/execution.repository";
import { createReviewWorkflow } from "../src/modules/orchestration/review-workflow";
import { seedCases } from "../src/persistence/seed";
import { createTestPool } from "./global-setup";

let pool: pg.Pool;
let app: ReturnType<typeof buildApp>;

beforeAll(() => {
  pool = createTestPool(inject("testSchema"));
  app = buildApp(pool);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("GET /api/cases", () => {
  it("lists the seeded synthetic cases", async () => {
    const response = await app.inject({ method: "GET", url: "/api/cases" });

    expect(response.statusCode).toBe(200);
    const cases = CaseListResponseSchema.parse(response.json());
    // Cases created by the tests below share this schema, so only the seeded ones are compared.
    const seeded = cases.filter((c) => seedCases.some((s) => s.id === c.id));
    expect(seeded.map((c) => c.reference)).toEqual(seedCases.map((c) => c.reference));
    expect(seeded[0]).toMatchObject({ customerName: "Synthetic Applicant Alpha", documentCount: 2 });
  });
});

describe("GET /api/cases/:caseId", () => {
  it("returns the case with its documents", async () => {
    const seeded = seedCases[0]!;
    const response = await app.inject({ method: "GET", url: `/api/cases/${seeded.id}` });

    expect(response.statusCode).toBe(200);
    const detail = CaseDetailSchema.parse(response.json());
    expect(detail.customerProfile).toEqual(seeded.customerProfile);
    expect(detail.identity).toEqual(seeded.identity);
    expect(detail.address).toEqual(seeded.address);
    expect(detail.employment).toEqual(seeded.employment);
    expect(detail.riskIndicators).toEqual(seeded.riskIndicators);
    expect(detail.documents.map((d) => d.id)).toEqual(seeded.documents.map((d) => d.id));
  });

  it("returns 404 for an unknown case", async () => {
    const response = await app.inject({ method: "GET", url: "/api/cases/c0000000-0000-4000-8000-0000000000ff" });
    expect(response.statusCode).toBe(404);
  });

  it("returns 400 for a malformed case id", async () => {
    const response = await app.inject({ method: "GET", url: "/api/cases/not-a-uuid" });
    expect(response.statusCode).toBe(400);
  });
});

/** A clean synthetic case: every agent completes with no finding, so a review can progress automatically. */
function newCaseRequest(fullName: string): CreateCaseRequest {
  return {
    customerProfile: { fullName, dateOfBirth: "1992-02-20", nationality: "ZZ", email: "manual@example.test", phone: "+00 0000 000099" },
    identity: { documentType: "passport", documentNumber: "SYN-P-M00001", issuingCountry: "ZZ", expiryDate: "2032-02-28" },
    address: { line1: "9 Manual Lane", city: "Testville", postalCode: "ZZ9 9ZZ", country: "ZZ" },
    employment: { status: "employed", employerName: "Example Co", occupation: "Tester", industry: "Retail", annualIncome: 30000 },
    riskIndicators: { politicallyExposed: false, sanctionsScreeningHit: false, highRiskJurisdiction: false, adverseMedia: false },
    documents: [
      {
        documentType: "passport",
        fileReference: "synthetic://manual/passport.pdf",
        extractionStatus: "extracted",
        metadata: {
          issueDate: "2022-02-28",
          expiryDate: "2032-02-28",
          extractedFields: { fullName, dateOfBirth: "1992-02-20", documentNumber: "SYN-P-M00001" },
        },
      },
      {
        documentType: "proof_of_address",
        fileReference: "synthetic://manual/utility-bill.pdf",
        extractionStatus: "extracted",
        metadata: { issueDate: "2026-12-01", extractedFields: { fullName, line1: "9 Manual Lane", postalCode: "ZZ9 9ZZ" } },
      },
    ],
  };
}

async function createCase(fullName: string): Promise<CaseDetail> {
  const response = await app.inject({ method: "POST", url: "/api/cases", payload: newCaseRequest(fullName) });
  expect(response.statusCode).toBe(201);
  return CaseDetailSchema.parse(response.json());
}

function patchCase(caseId: string, payload: unknown) {
  return app.inject({ method: "PATCH", url: `/api/cases/${caseId}`, payload: payload as Record<string, unknown> });
}

async function getCase(caseId: string) {
  return CaseDetailSchema.parse((await app.inject({ method: "GET", url: `/api/cases/${caseId}` })).json());
}

async function caseNames() {
  const cases = CaseListResponseSchema.parse((await app.inject({ method: "GET", url: "/api/cases" })).json());
  return cases.map((c) => c.customerName);
}

describe("POST /api/cases", () => {
  it("creates a synthetic case with its documents and lists it", async () => {
    const request = newCaseRequest("Synthetic Manual Create");
    const created = await createCase("Synthetic Manual Create");

    expect(created.reference).toMatch(/^SYN-M-[0-9A-F]{8}$/);
    expect(created).toMatchObject({
      customerProfile: request.customerProfile,
      identity: request.identity,
      address: request.address,
      employment: request.employment,
      riskIndicators: request.riskIndicators,
    });
    expect(created.documents.map(({ documentType, fileReference, extractionStatus, metadata }) => ({
      documentType,
      fileReference,
      extractionStatus,
      metadata,
    }))).toEqual(expect.arrayContaining(request.documents));
    expect(created.documents).toHaveLength(2);
    expect(created.documents.every((d) => d.caseId === created.id)).toBe(true);
    expect(await getCase(created.id)).toEqual(created);
    expect(await caseNames()).toContain("Synthetic Manual Create");
  });

  it("rejects invalid payloads with 400 and a message naming the field, and stores nothing", async () => {
    const valid = newCaseRequest("Synthetic Rejected Create");
    const invalid: [unknown, string][] = [
      [{ ...valid, address: undefined }, "address"],
      [{ ...valid, customerProfile: { ...valid.customerProfile, dateOfBirth: "12/02/1992" } }, "customerProfile.dateOfBirth"],
      [{ ...valid, customerProfile: { ...valid.customerProfile, email: "not-an-email" } }, "customerProfile.email"],
      [{ ...valid, employment: { ...valid.employment, annualIncome: -1 } }, "employment.annualIncome"],
      [{ ...valid, documents: [{ ...valid.documents[0]!, documentType: "selfie" }] }, "documents[0].documentType"],
      [{ ...valid, documents: [{ ...valid.documents[0]!, metadata: { extractedFields: { fullName: 7 } } }] }, "documents[0].metadata"],
      [{ ...valid, customerprofile: valid.customerProfile }, "customerprofile"],
    ];
    for (const [payload, field] of invalid) {
      const response = await app.inject({ method: "POST", url: "/api/cases", payload: payload as Record<string, unknown> });
      expect(response.statusCode, field).toBe(400);
      expect(response.json().error, field).toContain(field);
    }
    expect(await caseNames()).not.toContain("Synthetic Rejected Create");
  });
});

describe("PATCH /api/cases/:caseId", () => {
  it("replaces only the sections sent", async () => {
    const created = await createCase("Synthetic Manual Patch");
    const address = { line1: "10 Edited Road", line2: "Unit 2", city: "Mockford", postalCode: "ZZ8 8ZZ", country: "ZZ" };

    const response = await patchCase(created.id, { address });

    expect(response.statusCode).toBe(200);
    const updated = CaseDetailSchema.parse(response.json());
    expect(updated.address).toEqual(address);
    expect({ ...updated, address: created.address, updatedAt: created.updatedAt }).toEqual(created);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));
    expect(await getCase(created.id)).toEqual(updated);
  });

  it("edits, removes, and adds documents by replacing the list", async () => {
    const created = await createCase("Synthetic Manual Documents");
    const [passport, bill] = created.documents.toSorted((a, b) => a.documentType.localeCompare(b.documentType));
    const editedPassport = {
      id: passport!.id,
      documentType: passport!.documentType,
      fileReference: "synthetic://manual/passport-rescan.pdf",
      extractionStatus: "extracted" as const,
      metadata: { ...passport!.metadata, extractedFields: { ...passport!.metadata.extractedFields, documentNumber: "SYN-P-M00002" } },
    };
    const payslip = {
      documentType: "payslip" as const,
      fileReference: "synthetic://manual/payslip.pdf",
      extractionStatus: "pending" as const,
      metadata: { extractedFields: {} },
    };

    const response = await patchCase(created.id, { documents: [editedPassport, payslip] });

    expect(response.statusCode).toBe(200);
    const documents = CaseDetailSchema.parse(response.json()).documents;
    expect(documents).toHaveLength(2);
    expect(documents.map((d) => d.id)).not.toContain(bill!.id);
    expect(documents.find((d) => d.id === passport!.id)).toEqual({ ...editedPassport, caseId: created.id });
    expect(documents.find((d) => d.id !== passport!.id)).toMatchObject({ ...payslip, caseId: created.id });
  });

  it("rejects invalid payloads with 400 and leaves the case unchanged", async () => {
    const created = await createCase("Synthetic Manual Invalid Patch");
    const invalid: [unknown, string][] = [
      [{}, "at least one section"],
      [{ identity: { ...created.identity, expiryDate: "soon" } }, "identity.expiryDate"],
      [{ riskIndicators: { politicallyExposed: true } }, "riskIndicators.sanctionsScreeningHit"],
      [{ reference: "SYN-9999" }, "reference"],
      [{ documents: [{ ...created.documents[0]!, id: "not-a-uuid" }] }, "documents[0].id"],
      [{ documents: [{ ...created.documents[0]!, id: seedCases[0]!.documents[0]!.id }] }, "must belong to this case"],
    ];
    for (const [payload, message] of invalid) {
      const response = await patchCase(created.id, payload);
      expect(response.statusCode, message).toBe(400);
      expect(response.json().error, message).toContain(message);
    }
    expect(await getCase(created.id)).toEqual(created);
  });

  it("returns 404 for an unknown case and 400 for a malformed id", async () => {
    const address = newCaseRequest("x").address;
    expect((await patchCase(randomUUID(), { address })).statusCode).toBe(404);
    expect((await patchCase("not-a-uuid", { address })).statusCode).toBe(400);
  });
});

describe("GET /api/cases/:caseId/executions", () => {
  it("reviews a manually created case end to end and lists its executions newest first with their outcomes", async () => {
    const created = await createCase("Synthetic Manual Review");
    expect(CaseExecutionListResponseSchema.parse((await app.inject({ method: "GET", url: `/api/cases/${created.id}/executions` })).json())).toEqual([]);

    const started = await app.inject({
      method: "POST",
      url: `/api/cases/${created.id}/executions`,
      payload: { autonomyMode: "human_review_on_exception" },
    });
    const { executionId: automatic } = StartExecutionResponseSchema.parse(started.json());
    let summary = ExecutionSummarySchema.parse((await app.inject({ method: "GET", url: `/api/executions/${automatic}` })).json());
    for (let i = 0; i < 150 && (summary.status === "initialising" || summary.status === "running"); i++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      summary = ExecutionSummarySchema.parse((await app.inject({ method: "GET", url: `/api/executions/${automatic}` })).json());
    }
    expect(summary.status).toBe("completed");
    expect(summary.agentRuns.every((run) => run.status === "completed")).toBe(true);

    const reviewed = await createExecution(pool, await getCase(created.id), "human_approval_required");
    await createReviewWorkflow(pool).run(reviewed);
    const review = await app.inject({
      method: "POST",
      url: `/api/executions/${reviewed}/review`,
      payload: { action: "reject", reviewerId: "synthetic-reviewer" },
    });
    expect(review.statusCode).toBe(201);

    const response = await app.inject({ method: "GET", url: `/api/cases/${created.id}/executions` });
    expect(response.statusCode).toBe(200);
    const executions = CaseExecutionListResponseSchema.parse(response.json());
    expect(executions).toMatchObject([
      { id: reviewed, autonomyMode: "human_approval_required", status: "completed_with_manual_review", recommendation: "approve", reviewAction: "reject" },
      { id: automatic, autonomyMode: "human_review_on_exception", status: "completed", recommendation: "approve", reviewAction: null },
    ]);
    expect(executions.every((e) => e.completedAt !== null)).toBe(true);
  });

  it("returns 404 for an unknown case and 400 for a malformed id", async () => {
    expect((await app.inject({ method: "GET", url: `/api/cases/${randomUUID()}/executions` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/api/cases/not-a-uuid/executions" })).statusCode).toBe(400);
  });
});
