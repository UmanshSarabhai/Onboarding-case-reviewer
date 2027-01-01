import {
  ApprovalEventSchema,
  type AutonomyMode,
  CaseDetailSchema,
  CaseExecutionListResponseSchema,
  CaseListResponseSchema,
  type CreateCaseRequest,
  ExecutionSummarySchema,
  FindingListResponseSchema,
  StartExecutionResponseSchema,
  type SubmitReviewRequest,
  type UpdateCaseRequest,
} from "@onboarding/contracts";
import type { z } from "zod";

async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return schema.parse(await response.json());
}

export const fetchCases = () => getJson("/api/cases", CaseListResponseSchema);

export const fetchCase = (caseId: string) => getJson(`/api/cases/${caseId}`, CaseDetailSchema);

async function sendCase(method: "POST" | "PATCH", url: string, body: CreateCaseRequest | UpdateCaseRequest) {
  const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? `Request failed (${response.status})`);
  }
  return CaseDetailSchema.parse(await response.json());
}

export const createCase = (request: CreateCaseRequest) => sendCase("POST", "/api/cases", request);

export const updateCase = (caseId: string, request: UpdateCaseRequest) => sendCase("PATCH", `/api/cases/${caseId}`, request);

export const fetchCaseExecutions = (caseId: string) =>
  getJson(`/api/cases/${caseId}/executions`, CaseExecutionListResponseSchema);

/** Sending the same `idempotencyKey` again returns the execution it already started instead of starting another. */
export async function startExecution(caseId: string, autonomyMode: AutonomyMode, idempotencyKey: string) {
  const response = await fetch(`/api/cases/${caseId}/executions`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({ autonomyMode }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${response.status})`);
  }
  return StartExecutionResponseSchema.parse(await response.json());
}

export const fetchExecution = (executionId: string) => getJson(`/api/executions/${executionId}`, ExecutionSummarySchema);

export const fetchFindings = (executionId: string) =>
  getJson(`/api/executions/${executionId}/findings`, FindingListResponseSchema);

export async function submitReview(executionId: string, review: SubmitReviewRequest) {
  const response = await fetch(`/api/executions/${executionId}/review`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(review),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? `Request failed (${response.status})`);
  }
  return ApprovalEventSchema.parse(await response.json());
}
