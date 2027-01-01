import type { CaseDetail } from "@onboarding/contracts";
import { seedCases } from "../src/persistence/seed";

export const agentContext = {
  executionId: "e0000000-0000-4000-8000-000000000001",
  caseId: "c0000000-0000-4000-8000-000000000001",
  attempt: 1,
  signal: new AbortController().signal,
};

/** A case snapshot built from a seed case, without touching the database. */
export function snapshotOf(reference: string): CaseDetail {
  const seed = seedCases.find((c) => c.reference === reference)!;
  return {
    ...structuredClone(seed),
    documents: seed.documents.map((doc) => ({ ...structuredClone(doc), caseId: seed.id })),
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}
