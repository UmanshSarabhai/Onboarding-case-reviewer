import {
  CaseDetailSchema,
  CreateCaseRequestSchema,
  ExecutionSummarySchema,
  UpdateCaseRequestSchema,
  type PolicyReasonCode,
  type WorkflowStatus,
} from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createRecommendationAgent } from "../src/modules/agents/recommendation/recommendation.agent";
import { findCase } from "../src/modules/cases/case.repository";
import { createExecution, findExecution, listFindings } from "../src/modules/executions/execution.repository";
import { createReviewWorkflow } from "../src/modules/orchestration/review-workflow";
import { seedCases } from "../src/persistence/seed";
import type { ChatRequest } from "../src/providers/llm/llm-provider";
import { createTestPool } from "./global-setup";

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool(inject("testSchema"));
});

afterAll(async () => {
  await pool.end();
});

/** Never really waits between attempts, and gives the stub model a short budget so the timeout case is quick. */
const fastConfig = {
  agentPolicies: { recommendation: { timeoutMs: 1_000, maxAttempts: 2 } },
  sleep: async () => {},
};

interface Scenario {
  reference: string;
  status: WorkflowStatus;
  reasonCodes: PolicyReasonCode[];
  findingCodes: string[];
  /** Each Recommendation Agent attempt as `status` or `status:errorCode`. */
  recommendationAttempts: string[];
}

// Every case runs in human-review-on-exception mode with the deterministic stub model, exactly as the live demo does.
const scenarios: Scenario[] = [
  { reference: "SYN-0001", status: "completed", reasonCodes: [], findingCodes: [], recommendationAttempts: ["completed"] },
  {
    reference: "SYN-0002",
    status: "waiting_for_review",
    reasonCodes: ["MANDATORY_DOCUMENT_MISSING", "RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["REQUIRED_DOCUMENT_MISSING"],
    recommendationAttempts: ["completed"],
  },
  {
    reference: "SYN-0004",
    status: "waiting_for_review",
    reasonCodes: ["HIGH_SEVERITY_IDENTITY_INCONSISTENCY", "RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["DOCUMENT_NUMBER_MISMATCH", "NAME_MISMATCH"],
    recommendationAttempts: ["completed"],
  },
  {
    // The gate raises nothing for a possibly explainable address on its own; only the stub's manual_review escalates it.
    reference: "SYN-0006",
    status: "waiting_for_review",
    reasonCodes: ["RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["ADDRESS_MISMATCH", "ADDRESS_MISMATCH"],
    recommendationAttempts: ["completed"],
  },
  {
    reference: "SYN-0005",
    status: "waiting_for_review",
    reasonCodes: ["HIGH_RISK_INDICATOR", "RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["ADVERSE_MEDIA", "HIGH_RISK_INDUSTRY", "POLITICALLY_EXPOSED_PERSON"],
    recommendationAttempts: ["completed"],
  },
  {
    reference: "SYN-0007",
    status: "waiting_for_review",
    reasonCodes: ["INSUFFICIENT_EVIDENCE", "RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["IDENTITY_VALUE_AMBIGUOUS", "RISK_RULE_INCONCLUSIVE"],
    recommendationAttempts: ["completed"],
  },
  {
    reference: "SYN-0008",
    status: "waiting_for_review",
    reasonCodes: ["REQUIRED_AGENT_FAILED"],
    findingCodes: [],
    recommendationAttempts: ["timed_out:TIMEOUT", "timed_out:TIMEOUT"],
  },
  {
    reference: "SYN-0009",
    status: "waiting_for_review",
    reasonCodes: ["REQUIRED_AGENT_FAILED"],
    findingCodes: [],
    recommendationAttempts: ["failed:INVALID_OUTPUT", "failed:INVALID_OUTPUT"],
  },
  {
    reference: "SYN-0010",
    status: "waiting_for_review",
    reasonCodes: ["HIGH_SEVERITY_IDENTITY_INCONSISTENCY", "RECOMMENDATION_NOT_APPROVE"],
    findingCodes: ["DATE_OF_BIRTH_MISMATCH"],
    recommendationAttempts: ["completed"],
  },
];

async function startExecution(reference: string) {
  const snapshot = CaseDetailSchema.parse(await findCase(pool, seedCases.find((c) => c.reference === reference)!.id));
  return createExecution(pool, snapshot, "human_review_on_exception");
}

describe.concurrent("synthetic demo scenarios", () => {
  const labelled = scenarios.map((s) => ({ ...s, label: seedCases.find((c) => c.reference === s.reference)!.demoScenario }));

  it("covers each of the nine numbered demo scenarios once", () => {
    expect(labelled.map((s) => Number.parseInt(s.label, 10)).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it.each(labelled)("$reference: $label", async ({ reference, status, reasonCodes, findingCodes, recommendationAttempts }) => {
    const executionId = await startExecution(reference);
    await createReviewWorkflow(pool, {}, fastConfig).run(executionId);

    const summary = ExecutionSummarySchema.parse(await findExecution(pool, executionId));
    expect(summary.status).toBe(status);
    expect(summary.policyEvaluation?.reasonCodes).toEqual(reasonCodes);
    expect((await listFindings(pool, executionId)).map((f) => f.code).sort()).toEqual(findingCodes);
    expect(
      summary.agentRuns
        .filter((run) => run.agentId === "recommendation")
        .map((run) => (run.error ? `${run.status}:${run.error.code}` : run.status)),
    ).toEqual(recommendationAttempts);
    // No recommendation is recorded unless an attempt was accepted.
    expect(summary.recommendation === null).toBe(!recommendationAttempts.includes("completed"));
    expect(summary.metrics).toEqual({
      latencyMs: expect.any(Number),
      retryCount: recommendationAttempts.length - 1,
      tokenUsage: null,
    });
  });
});

describe("demo faults", () => {
  it("never reach a real model: the prompt omits them, and a non-stub provider reviews the case normally", async () => {
    const executionId = await startExecution("SYN-0008");
    const requests: ChatRequest[] = [];
    const recommendation = createRecommendationAgent({
      async complete(request) {
        requests.push(request);
        const output = { outcome: "approve", rationale: "No findings.", unresolvedIssues: [], citedFindingIds: [] };
        return { content: JSON.stringify(output), model: "mock-model", tokenUsage: { promptTokens: 120, completionTokens: 30, totalTokens: 150 } };
      },
    });

    await createReviewWorkflow(pool, { recommendation }, fastConfig).run(executionId);

    expect(requests).toHaveLength(1);
    expect(requests[0]!.user).not.toContain("provider_timeout");
    expect(requests[0]!.user).not.toContain("demoFault");
    const summary = ExecutionSummarySchema.parse(await findExecution(pool, executionId));
    expect(summary.status).toBe("completed");
    expect(summary.agentRuns.find((run) => run.agentId === "recommendation")?.tokenUsage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      totalTokens: 150,
    });
    expect(summary.metrics).toMatchObject({ retryCount: 0, tokenUsage: { promptTokens: 120, completionTokens: 30, totalTokens: 150 } });
  });

  it("cannot be set through the API's case requests, only by the seed", () => {
    const { id: _id, reference: _reference, demoScenario: _scenario, demoFault: _fault, documents, ...sections } = seedCases[0]!;
    const body = { ...sections, documents: documents.map(({ id: _, ...doc }) => doc) };

    expect(CreateCaseRequestSchema.safeParse(body).success).toBe(true);
    expect(CreateCaseRequestSchema.safeParse({ ...body, demoFault: "provider_timeout" }).success).toBe(false);
    expect(UpdateCaseRequestSchema.safeParse({ demoFault: "provider_timeout" }).success).toBe(false);
  });
});
