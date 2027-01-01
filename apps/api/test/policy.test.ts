import { randomUUID } from "node:crypto";
import { CaseDetailSchema, ExecutionSummarySchema, type AutonomyMode, type EvidenceReference, type FindingSeverity } from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp } from "../src/app";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import { DOCUMENT_COMPLETENESS_SCHEMA_VERSION } from "../src/modules/agents/document/document-completeness.schema";
import { identityConsistencyAgent } from "../src/modules/agents/identity/identity-consistency.agent";
import { IDENTITY_CONSISTENCY_SCHEMA_VERSION } from "../src/modules/agents/identity/identity-consistency.schema";
import { findCase } from "../src/modules/cases/case.repository";
import { createExecution, findExecution, listFindings } from "../src/modules/executions/execution.repository";
import { createReviewWorkflow } from "../src/modules/orchestration/review-workflow";
import { evaluatePolicy, POLICY_VERSION, type PolicyFacts } from "../src/modules/policies/review-policy";
import { createTestPool } from "./global-setup";
import { snapshotOf } from "./snapshot";

const AT = new Date("2027-01-01T08:00:00.000Z");
const ANALYSIS_AGENTS = ["document_completeness", "identity_consistency", "risk_indicator"];
const completed = (agentId: string) => ({ agentId, status: "completed" as const, errorCode: null });

function facts(overrides: Partial<PolicyFacts> = {}): PolicyFacts {
  return {
    autonomyMode: "human_review_on_exception",
    agentRuns: [...ANALYSIS_AGENTS, "recommendation"].map(completed),
    findings: [],
    recommendation: { outcome: "approve", citedFindingIds: [] },
    ...overrides,
  };
}

function finding(
  agentId: string,
  code: string,
  severity: FindingSeverity,
  evidenceReferences: EvidenceReference[] = [{ sourceId: "case", field: "documents" }],
) {
  return { id: randomUUID(), agentId, code, severity, evidenceReferences };
}

/** Findings cited by a proposed approval, so only the findings' own rules can raise an exception. */
function approved(...findings: PolicyFacts["findings"]): PolicyFacts {
  return facts({ findings, recommendation: { outcome: "approve", citedFindingIds: findings.map((f) => f.id) } });
}

const postcode = (observedValue?: string): EvidenceReference => ({
  sourceId: "d0000000-0000-4000-8000-000000000002",
  field: "metadata.extractedFields.postalCode",
  observedValue,
});

describe("evaluatePolicy", () => {
  it("passes a clean case with a proposed approval in review-on-exception mode", () => {
    expect(evaluatePolicy(facts(), AT)).toStrictEqual({
      requiresHumanReview: false,
      reasonCodes: [],
      policyVersion: POLICY_VERSION,
      evaluatedAt: "2027-01-01T08:00:00.000Z",
    });
  });

  it("requires a person for every case in approval-required mode", () => {
    expect(evaluatePolicy(facts({ autonomyMode: "human_approval_required" }), AT)).toMatchObject({
      requiresHumanReview: true,
      reasonCodes: ["APPROVAL_REQUIRED_BY_MODE"],
    });
  });

  // Every case below proposes approve: an approving recommendation never overrides a deterministic exception.
  it.each<[string, PolicyFacts]>([
    ["MANDATORY_DOCUMENT_MISSING", approved(finding("document_completeness", "REQUIRED_DOCUMENT_MISSING", "high"))],
    ["HIGH_SEVERITY_IDENTITY_INCONSISTENCY", approved(finding("identity_consistency", "DATE_OF_BIRTH_MISMATCH", "high"))],
    ["HIGH_RISK_INDICATOR", approved(finding("risk_indicator", "ADVERSE_MEDIA", "medium"))],
    ["INSUFFICIENT_EVIDENCE", approved(finding("risk_indicator", "RISK_RULE_INCONCLUSIVE", "low"))],
    ["INSUFFICIENT_EVIDENCE", approved(finding("document_completeness", "DOCUMENT_EXPIRED", "high"))],
    ["INSUFFICIENT_EVIDENCE", approved(finding("identity_consistency", "NAME_PARTIAL_MATCH", "low"))],
    [
      "REQUIRED_AGENT_FAILED",
      facts({
        agentRuns: [completed("document_completeness"), completed("identity_consistency"), { agentId: "risk_indicator", status: "failed", errorCode: "AGENT_EXCEPTION" }],
        recommendation: null,
      }),
    ],
    ["RECOMMENDATION_UNKNOWN_FINDING", facts({ recommendation: { outcome: "approve", citedFindingIds: [randomUUID()] } })],
    ["RECOMMENDATION_NOT_APPROVE", facts({ recommendation: { outcome: "manual_review", citedFindingIds: [] } })],
    ["RECOMMENDATION_NOT_APPROVE", facts({ recommendation: { outcome: "reject", citedFindingIds: [] } })],
  ])("raises only %s for its exception", (code, input) => {
    expect(evaluatePolicy(input, AT)).toMatchObject({ requiresHumanReview: true, reasonCodes: [code] });
  });

  it("escalates a recommendation the supervisor rejected for citing an unknown finding", () => {
    const input = facts({
      agentRuns: [...ANALYSIS_AGENTS.map(completed), { agentId: "recommendation", status: "failed", errorCode: "UNKNOWN_FINDING_REFERENCE" }],
      recommendation: null,
    });
    expect(evaluatePolicy(input, AT).reasonCodes).toEqual(["REQUIRED_AGENT_FAILED", "RECOMMENDATION_UNKNOWN_FINDING"]);
  });

  it("accepts an agent that completed on a later attempt", () => {
    const input = facts({ agentRuns: [{ agentId: "risk_indicator", status: "failed", errorCode: "AGENT_EXCEPTION" }, ...facts().agentRuns] });
    expect(evaluatePolicy(input, AT).requiresHumanReview).toBe(false);
  });

  it("raises CONFLICTING_FINDINGS when two agents report different values for the same evidence", () => {
    const input = approved(
      finding("document_completeness", "MANDATORY_FIELD_EMPTY", "medium", [postcode("")]),
      finding("identity_consistency", "ADDRESS_MISMATCH", "medium", [postcode("ZZ9 9ZZ")]),
    );
    expect(evaluatePolicy(input, AT).reasonCodes).toEqual(["CONFLICTING_FINDINGS", "INSUFFICIENT_EVIDENCE"]);
  });

  it("does not treat agreeing values, values from one agent, or absent values as a conflict", () => {
    const oneAgent = approved(
      finding("identity_consistency", "ADDRESS_MISMATCH", "medium", [postcode("ZZ9 9ZZ")]),
      finding("identity_consistency", "ADDRESS_MISMATCH", "medium", [postcode("ZZ8 8ZZ")]),
    );
    expect(evaluatePolicy(oneAgent, AT).reasonCodes).not.toContain("CONFLICTING_FINDINGS");
    const agreeing = approved(
      finding("identity_consistency", "ADDRESS_MISMATCH", "medium", [postcode("ZZ9 9ZZ")]),
      finding("document_completeness", "DOCUMENT_EXPIRED", "high", [postcode("ZZ9 9ZZ")]),
      finding("risk_indicator", "ADVERSE_MEDIA", "medium", [postcode()]),
    );
    expect(evaluatePolicy(agreeing, AT).reasonCodes).not.toContain("CONFLICTING_FINDINGS");
  });

  it("lets an address mismatch progress only when the recommendation proposes approval", () => {
    const mismatch = finding("identity_consistency", "ADDRESS_MISMATCH", "medium", [postcode("ZZ9 9ZZ")]);
    expect(evaluatePolicy(approved(mismatch), AT).requiresHumanReview).toBe(false);
    const reviewed = facts({ findings: [mismatch], recommendation: { outcome: "manual_review", citedFindingIds: [mismatch.id] } });
    expect(evaluatePolicy(reviewed, AT).reasonCodes).toEqual(["RECOMMENDATION_NOT_APPROVE"]);
  });

  it("returns reason codes in a fixed order, whatever the order of the facts", () => {
    const findings = [
      finding("risk_indicator", "RISK_RULE_INCONCLUSIVE", "low"),
      finding("risk_indicator", "POLITICALLY_EXPOSED_PERSON", "high"),
      finding("document_completeness", "REQUIRED_DOCUMENT_MISSING", "high"),
    ];
    const expected = ["MANDATORY_DOCUMENT_MISSING", "HIGH_RISK_INDICATOR", "INSUFFICIENT_EVIDENCE"];
    expect(evaluatePolicy(approved(...findings), AT).reasonCodes).toEqual(expected);
    expect(evaluatePolicy(approved(...findings.reverse()), AT).reasonCodes).toEqual(expected);
  });
});

describe("policy gate in the review workflow", () => {
  let pool: pg.Pool;

  beforeAll(() => {
    pool = createTestPool(inject("testSchema"));
  });

  afterAll(async () => {
    await pool.end();
  });

  async function startExecution(reference: string, autonomyMode: AutonomyMode) {
    const snapshot = CaseDetailSchema.parse(await findCase(pool, snapshotOf(reference).id));
    return createExecution(pool, snapshot, autonomyMode);
  }

  async function events(executionId: string) {
    const { rows } = await pool.query(
      "SELECT event_type, payload FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
      [executionId],
    );
    return rows;
  }

  it("completes a case without exceptions in review-on-exception mode, recording only a synthetic outcome", async () => {
    const executionId = await startExecution("SYN-0001", "human_review_on_exception");
    const app = buildApp(pool);
    try {
      await createReviewWorkflow(pool).run(executionId);
      const summary = ExecutionSummarySchema.parse((await app.inject({ method: "GET", url: `/api/executions/${executionId}` })).json());

      expect(summary.status).toBe("completed");
      expect(summary.recommendation?.outcome).toBe("approve");
      expect(summary.policyEvaluation).toMatchObject({
        requiresHumanReview: false,
        reasonCodes: [],
        policyVersion: POLICY_VERSION,
        decisionId: summary.recommendation!.id,
        syntheticOutcome: "eligible_for_automatic_progression",
      });
      expect((await events(executionId)).slice(-2)).toEqual([
        {
          event_type: "policy_evaluated",
          payload: {
            policyEvaluationId: summary.policyEvaluation!.id,
            policyVersion: POLICY_VERSION,
            requiresHumanReview: false,
            reasonCodes: [],
            syntheticOutcome: "eligible_for_automatic_progression",
          },
        },
        { event_type: "execution_completed", payload: { status: "completed", syntheticOutcome: "eligible_for_automatic_progression" } },
      ]);
    } finally {
      await app.close();
    }
  });

  it("pauses the same clean case for review in approval-required mode, with no synthetic outcome", async () => {
    const executionId = await startExecution("SYN-0001", "human_approval_required");
    await createReviewWorkflow(pool).run(executionId);

    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    expect(summary?.policyEvaluation).toMatchObject({ reasonCodes: ["APPROVAL_REQUIRED_BY_MODE"], syntheticOutcome: null });
    expect((await events(executionId)).at(-1)).toEqual({
      event_type: "human_review_required",
      payload: { reasonCodes: ["APPROVAL_REQUIRED_BY_MODE"] },
    });
  });

  it.each([
    [
      "SYN-0003",
      ["MANDATORY_DOCUMENT_MISSING", "HIGH_SEVERITY_IDENTITY_INCONSISTENCY", "HIGH_RISK_INDICATOR", "INSUFFICIENT_EVIDENCE", "RECOMMENDATION_NOT_APPROVE"],
    ],
    ["SYN-0005", ["HIGH_RISK_INDICATOR", "RECOMMENDATION_NOT_APPROVE"]],
  ])("pauses %s for review in review-on-exception mode with its reason codes", async (reference, reasonCodes) => {
    const executionId = await startExecution(reference, "human_review_on_exception");
    await createReviewWorkflow(pool).run(executionId);

    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    expect(summary?.policyEvaluation).toMatchObject({ requiresHumanReview: true, reasonCodes, syntheticOutcome: null });
  });

  it("preserves conflicting findings from two agents and escalates them", async () => {
    const executionId = await startExecution("SYN-0001", "human_review_on_exception");
    const passportName = {
      sourceId: "d0000000-0000-4000-8000-000000000001",
      field: "metadata.extractedFields.fullName",
    };
    await createReviewWorkflow(pool, {
      documentCompleteness: {
        ...documentCompletenessAgent,
        run: async (input, context) => ({
          agentId: documentCompletenessAgent.id,
          executionId: context.executionId,
          status: "completed",
          output: {
            referenceDate: input.referenceDate,
            findings: [
              {
                code: "MANDATORY_FIELD_EMPTY",
                severity: "medium",
                description: "The passport has no value for mandatory field \"fullName\".",
                evidenceReferences: [{ ...passportName, observedValue: "" }],
              },
            ],
          },
          durationMs: 1,
          promptVersion: "n/a",
          schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
        }),
      },
      identityConsistency: {
        ...identityConsistencyAgent,
        run: async (_input, context) => ({
          agentId: identityConsistencyAgent.id,
          executionId: context.executionId,
          status: "completed",
          output: {
            findings: [
              {
                code: "NAME_PARTIAL_MATCH",
                severity: "low",
                description: "The name on the passport only partly matches the application.",
                evidenceReferences: [
                  { sourceId: "case", field: "customerProfile.fullName", observedValue: "Synthetic Applicant Alpha" },
                  { ...passportName, observedValue: "Synthetic Applicant Alpha" },
                ],
              },
            ],
          },
          durationMs: 1,
          promptVersion: "n/a",
          schemaVersion: IDENTITY_CONSISTENCY_SCHEMA_VERSION,
        }),
      },
    }).run(executionId);

    expect((await listFindings(pool, executionId)).map((f) => `${f.agentId}:${f.code}`).sort()).toEqual([
      "document_completeness:MANDATORY_FIELD_EMPTY",
      "identity_consistency:NAME_PARTIAL_MATCH",
    ]);
    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    expect(summary?.policyEvaluation?.reasonCodes).toEqual(["CONFLICTING_FINDINGS", "INSUFFICIENT_EVIDENCE", "RECOMMENDATION_NOT_APPROVE"]);
  });

  it("keeps the first evaluation when the graph re-runs", async () => {
    const executionId = await startExecution("SYN-0001", "human_review_on_exception");
    const workflow = createReviewWorkflow(pool);
    await workflow.run(executionId);
    const first = (await findExecution(pool, executionId))?.policyEvaluation;
    await workflow.run(executionId);

    expect((await findExecution(pool, executionId))?.policyEvaluation).toEqual(first);
    const { rows } = await pool.query("SELECT count(*)::int AS count FROM policy_evaluations WHERE execution_id = $1", [executionId]);
    expect(rows[0].count).toBe(1);
    expect((await events(executionId)).filter((event) => event.event_type === "policy_evaluated")).toHaveLength(1);
  });
});
