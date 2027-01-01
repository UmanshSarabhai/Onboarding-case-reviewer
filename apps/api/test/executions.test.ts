import { randomUUID } from "node:crypto";
import {
  CaseDetailSchema,
  ExecutionSummarySchema,
  FindingListResponseSchema,
  StartExecutionResponseSchema,
  type AgentResult,
} from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp } from "../src/app";
import { findCase } from "../src/modules/cases/case.repository";
import type { Agent } from "../src/modules/agents/agent";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import {
  DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
  type DocumentCompletenessOutput,
} from "../src/modules/agents/document/document-completeness.schema";
import { identityConsistencyAgent } from "../src/modules/agents/identity/identity-consistency.agent";
import { IDENTITY_CONSISTENCY_SCHEMA_VERSION } from "../src/modules/agents/identity/identity-consistency.schema";
import { riskIndicatorAgent } from "../src/modules/agents/risk/risk-indicator.agent";
import { RISK_INDICATOR_SCHEMA_VERSION } from "../src/modules/agents/risk/risk-indicator.schema";
import { createExecution, findExecution, listFindings, loadExecutionForRun } from "../src/modules/executions/execution.repository";
import { evidenceResolves } from "../src/modules/orchestration/evidence";
import { createReviewWorkflow, type ReviewAgents } from "../src/modules/orchestration/review-workflow";
import { createCheckpointer } from "../src/persistence/checkpointer";
import { seedCases } from "../src/persistence/seed";
import { createTestPool } from "./global-setup";

const alpha = seedCases[0]!;
// cases.test.ts shares this schema and asserts on SYN-0001, so only SYN-0002 is edited here.
const bravo = seedCases[1]!;
const charlie = seedCases[2]!;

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

type DocumentAgent = ReviewAgents["documentCompleteness"];

function mockAgent(run: DocumentAgent["run"]): DocumentAgent {
  return { id: documentCompletenessAgent.id, version: "test", promptVersion: "n/a", run };
}

async function startExecution(caseId: string) {
  const snapshot = CaseDetailSchema.parse(await findCase(pool, caseId));
  return createExecution(pool, snapshot, "human_review_on_exception");
}

async function eventTypes(executionId: string) {
  const { rows } = await pool.query(
    "SELECT sequence_number, event_type FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
    [executionId],
  );
  expect(rows.map((row) => row.sequence_number)).toEqual(rows.map((_, i) => i + 1));
  return rows.map((row) => row.event_type);
}

const ALL_AGENTS_COMPLETED = [...Array(3).fill("agent_started"), ...Array(3).fill("agent_completed")];
const RECOMMENDED = ["findings_aggregated", "recommendation_started", "recommendation_completed", "policy_evaluated"];
const COMPLETED_TAIL = [...RECOMMENDED, "execution_completed"];
const PAUSED_TAIL = [...RECOMMENDED, "human_review_required"];
const AGENT_FAILED_TAIL = ["findings_aggregated", "policy_evaluated", "human_review_required"];

/** Parallel agents interleave their events; the events around them keep a fixed order. */
async function expectParallelEvents(executionId: string, agentEvents: string[], tail: string[]) {
  const types = await eventTypes(executionId);
  expect(types[0]).toBe("execution_started");
  expect(types.slice(1, -tail.length).sort()).toEqual([...agentEvents].sort());
  expect(types.slice(-tail.length)).toEqual(tail);
}

async function runStatuses(executionId: string): Promise<Record<string, string>> {
  const { rows } = await pool.query("SELECT agent_id, status FROM agent_runs WHERE execution_id = $1", [executionId]);
  return Object.fromEntries(rows.map((row) => [row.agent_id, row.status]));
}

async function waitUntil(condition: () => Promise<boolean>, description: string) {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting until ${description}`);
}

function gated<Input, Output>(agent: Agent<Input, Output>, gate: Promise<void>): Agent<Input, Output> {
  return {
    ...agent,
    run: async (input, context) => {
      await gate;
      return agent.run(input, context);
    },
  };
}

async function waitForTerminal(testApp: ReturnType<typeof buildApp>, executionId: string) {
  for (let i = 0; i < 150; i++) {
    const response = await testApp.inject({ method: "GET", url: `/api/executions/${executionId}` });
    const summary = ExecutionSummarySchema.parse(response.json());
    if (summary.status !== "initialising" && summary.status !== "running") return summary;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Execution ${executionId} did not reach a terminal status`);
}

describe("POST /api/cases/:caseId/executions", () => {
  it("returns an execution ID before the review finishes, then ends with every agent's findings", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gatedApp = buildApp(pool, {
      agents: {
        documentCompleteness: {
          ...documentCompletenessAgent,
          run: async (input, context) => {
            await gate;
            return documentCompletenessAgent.run(input, context);
          },
        },
      },
    });

    try {
      const response = await gatedApp.inject({
        method: "POST",
        url: `/api/cases/${charlie.id}/executions`,
        payload: { autonomyMode: "human_approval_required" },
      });
      expect(response.statusCode).toBe(202);
      const { executionId } = StartExecutionResponseSchema.parse(response.json());

      const pending = ExecutionSummarySchema.parse(
        (await gatedApp.inject({ method: "GET", url: `/api/executions/${executionId}` })).json(),
      );
      expect(pending).toMatchObject({ caseId: charlie.id, caseReference: "SYN-0003", autonomyMode: "human_approval_required" });
      expect(["initialising", "running"]).toContain(pending.status);

      release();
      const summary = await waitForTerminal(gatedApp, executionId);
      expect(summary.status).toBe("waiting_for_review");
      expect(summary.policyEvaluation?.reasonCodes).toContain("APPROVAL_REQUIRED_BY_MODE");
      expect(summary.completedAt).toBeNull();
      const schemaVersions = {
        document_completeness: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
        identity_consistency: IDENTITY_CONSISTENCY_SCHEMA_VERSION,
        risk_indicator: RISK_INDICATOR_SCHEMA_VERSION,
      };
      expect(summary.agentRuns.map((run) => run.agentId).sort()).toEqual([...Object.keys(schemaVersions), "recommendation"].sort());
      for (const run of summary.agentRuns.filter((r) => r.agentId !== "recommendation")) {
        expect(run).toMatchObject({
          attempt: 1,
          status: "completed",
          agentVersion: "1.0.0",
          promptVersion: "n/a",
          schemaVersion: schemaVersions[run.agentId as keyof typeof schemaVersions],
          model: null,
          error: null,
        });
        expect(run.durationMs).not.toBeNull();
      }

      const findingsResponse = await gatedApp.inject({ method: "GET", url: `/api/executions/${executionId}/findings` });
      expect(findingsResponse.statusCode).toBe(200);
      const findings = FindingListResponseSchema.parse(findingsResponse.json());
      expect(findings.map((f) => f.code).sort()).toEqual([
        "DATE_OF_BIRTH_MISMATCH",
        "HIGH_RISK_JURISDICTION",
        "MANDATORY_FIELD_EMPTY",
        "REQUIRED_DOCUMENT_MISSING",
      ]);

      const { caseSnapshot } = await loadExecutionForRun(pool, executionId);
      for (const finding of findings) {
        const run = summary.agentRuns.find((r) => r.agentId === finding.agentId);
        expect(finding).toMatchObject({ executionId, agentRunId: run!.id });
        expect(finding.evidenceReferences.length).toBeGreaterThan(0);
        for (const reference of finding.evidenceReferences) expect(evidenceResolves(caseSnapshot, reference)).toBe(true);
      }

      await expectParallelEvents(executionId, ALL_AGENTS_COMPLETED, PAUSED_TAIL);
      const checkpoints = await pool.query("SELECT count(*)::int AS count FROM checkpoints WHERE thread_id = $1", [executionId]);
      expect(checkpoints.rows[0].count).toBeGreaterThan(0);
    } finally {
      release();
      await gatedApp.close();
    }
  });

  describe("with an Idempotency-Key", () => {
    /** A document agent that counts its calls and holds until released, so a second workflow would show up. */
    function heldDocumentAgent() {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const calls = { count: 0 };
      const agent = mockAgent(async (input, context) => {
        calls.count++;
        await gate;
        return documentCompletenessAgent.run(input, context);
      });
      return { agent, calls, release };
    }

    function start(testApp: ReturnType<typeof buildApp>, key: string | undefined, autonomyMode = "human_review_on_exception") {
      return testApp.inject({
        method: "POST",
        url: `/api/cases/${charlie.id}/executions`,
        headers: key === undefined ? {} : { "idempotency-key": key },
        payload: { autonomyMode },
      });
    }

    async function executionsWithKey(key: string) {
      const { rows } = await pool.query("SELECT id FROM workflow_executions WHERE idempotency_key = $1", [key]);
      return rows.map((row) => row.id as string);
    }

    /** Releases the held agent, waits for the one execution to finish, and checks exactly one workflow ran it. */
    async function expectOneWorkflow(testApp: ReturnType<typeof buildApp>, held: ReturnType<typeof heldDocumentAgent>, id: string) {
      held.release();
      await waitForTerminal(testApp, id);
      expect(held.calls.count).toBe(1);
      const types = await eventTypes(id);
      expect(types.filter((type) => type === "execution_started")).toHaveLength(1);
      expect(types).not.toContain("agent_retry_started");
    }

    it("returns the same execution for a repeated request and starts one workflow", async () => {
      const held = heldDocumentAgent();
      const heldApp = buildApp(pool, { agents: { documentCompleteness: held.agent } });
      const key = randomUUID();
      try {
        const first = await start(heldApp, key);
        const second = await start(heldApp, key);

        expect([first.statusCode, second.statusCode]).toEqual([202, 200]);
        const { executionId } = StartExecutionResponseSchema.parse(first.json());
        expect(StartExecutionResponseSchema.parse(second.json()).executionId).toBe(executionId);
        expect(await executionsWithKey(key)).toEqual([executionId]);
        await expectOneWorkflow(heldApp, held, executionId);

        // The key still identifies the same execution after it has finished.
        expect((await start(heldApp, key)).json()).toEqual({ executionId });
      } finally {
        held.release();
        await heldApp.close();
      }
    });

    it("creates one execution when two requests with the same key arrive at the same time", async () => {
      const held = heldDocumentAgent();
      const heldApp = buildApp(pool, { agents: { documentCompleteness: held.agent } });
      const key = randomUUID();
      try {
        const responses = await Promise.all([start(heldApp, key), start(heldApp, key)]);

        expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 202]);
        const ids = responses.map((response) => StartExecutionResponseSchema.parse(response.json()).executionId);
        expect(ids[0]).toBe(ids[1]);
        expect(await executionsWithKey(key)).toEqual([ids[0]]);
        await expectOneWorkflow(heldApp, held, ids[0]!);
      } finally {
        held.release();
        await heldApp.close();
      }
    });

    it("refuses a repeated key with a different autonomy mode", async () => {
      const key = randomUUID();
      const first = await start(app, key, "human_review_on_exception");
      const { executionId } = StartExecutionResponseSchema.parse(first.json());

      const conflicting = await start(app, key, "human_approval_required");

      expect(conflicting.statusCode).toBe(422);
      expect(conflicting.json()).toEqual({
        error: "This Idempotency-Key was already used to start a review with a different autonomy mode",
      });
      expect(await executionsWithKey(key)).toEqual([executionId]);
      expect((await waitForTerminal(app, executionId)).autonomyMode).toBe("human_review_on_exception");
    });

    it("starts a new execution for every request without a key, and rejects an invalid key", async () => {
      const responses = [await start(app, undefined), await start(app, undefined)];
      const ids = responses.map((response) => StartExecutionResponseSchema.parse(response.json()).executionId);
      expect(responses.map((response) => response.statusCode)).toEqual([202, 202]);
      expect(ids[0]).not.toBe(ids[1]);

      for (const key of ["   ", "k".repeat(201)]) expect((await start(app, key)).statusCode).toBe(400);
      for (const id of ids) await waitForTerminal(app, id);
    });
  });

  it("rejects an unknown autonomy mode", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/cases/${alpha.id}/executions`,
      payload: { autonomyMode: "fully_autonomous" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("returns 404 for an unknown case", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/cases/${randomUUID()}/executions`,
      payload: { autonomyMode: "human_review_on_exception" },
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("GET /api/executions/:executionId", () => {
  it("returns 404 for an unknown execution and its findings", async () => {
    const id = randomUUID();
    expect((await app.inject({ method: "GET", url: `/api/executions/${id}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/executions/${id}/findings` })).statusCode).toBe(404);
  });
});

describe("review workflow", () => {
  it("reviews the snapshot taken at start, not the case as edited afterwards", async () => {
    const before = CaseDetailSchema.parse(await findCase(pool, bravo.id));
    const executionId = await createExecution(pool, before, "human_approval_required");

    const nationalId = before.documents[0]!;
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/cases/${bravo.id}`,
      payload: {
        customerProfile: { ...before.customerProfile, fullName: "Edited Synthetic Name" },
        documents: [
          { ...nationalId, fileReference: "synthetic://SYN-0002/national-id-rescan.pdf" },
          {
            documentType: "proof_of_address",
            fileReference: "synthetic://SYN-0002/late-upload.pdf",
            extractionStatus: "extracted",
            metadata: { extractedFields: { fullName: "Edited Synthetic Name", line1: "22 Sample Road", postalCode: "ZZ2 2ZZ" } },
          },
        ],
      },
    });
    expect(edit.statusCode).toBe(200);
    const after = CaseDetailSchema.parse(await findCase(pool, bravo.id));
    expect(after.customerProfile.fullName).toBe("Edited Synthetic Name");
    expect(after.documents).toHaveLength(2);
    expect(after.documents.find((d) => d.id === nationalId.id)?.fileReference).toBe("synthetic://SYN-0002/national-id-rescan.pdf");

    await createReviewWorkflow(pool).run(executionId);

    expect((await loadExecutionForRun(pool, executionId)).caseSnapshot).toEqual(before);
    expect((await listFindings(pool, executionId)).map((f) => f.code)).toEqual(["REQUIRED_DOCUMENT_MISSING"]);
  });

  it("fails the agent run and pauses the execution for review when output does not match the schema", async () => {
    const executionId = await startExecution(alpha.id);
    const agent = mockAgent(async (_input, context) => ({
      agentId: documentCompletenessAgent.id,
      executionId: context.executionId,
      status: "completed",
      output: { referenceDate: "not-a-date", findings: [{ code: "MADE_UP", description: "x", severity: "high" }] },
      durationMs: 1,
      promptVersion: "n/a",
      schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
    }) as unknown as AgentResult<DocumentCompletenessOutput>);

    await createReviewWorkflow(pool, { documentCompleteness: agent }).run(executionId);

    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    // Invalid output gets one repair attempt, then the agent fails.
    const documentRuns = summary?.agentRuns.filter((run) => run.agentId === "document_completeness");
    expect(documentRuns?.map((run) => [run.attempt, run.status, run.error?.code])).toEqual([
      [1, "failed", "INVALID_OUTPUT"],
      [2, "failed", "INVALID_OUTPUT"],
    ]);
    expect(await listFindings(pool, executionId)).toEqual([]);
    await expectParallelEvents(
      executionId,
      [...Array(3).fill("agent_started"), "agent_completed", "agent_completed", "agent_failed", "agent_retry_started", "agent_failed"],
      AGENT_FAILED_TAIL,
    );
  });

  it("rejects findings whose evidence does not resolve to the snapshot", async () => {
    const executionId = await startExecution(alpha.id);
    const agent = mockAgent(async (input, context) => ({
      agentId: documentCompletenessAgent.id,
      executionId: context.executionId,
      status: "completed",
      output: {
        referenceDate: input.referenceDate,
        findings: [
          {
            code: "DOCUMENT_EXPIRED",
            description: "Invented document",
            severity: "high",
            evidenceReferences: [{ sourceId: randomUUID(), field: "metadata.expiryDate" }],
          },
        ],
      },
      durationMs: 1,
      promptVersion: "n/a",
      schemaVersion: DOCUMENT_COMPLETENESS_SCHEMA_VERSION,
    }));

    await createReviewWorkflow(pool, { documentCompleteness: agent }).run(executionId);

    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    expect(summary?.agentRuns.find((run) => run.agentId === "document_completeness")?.error?.code).toBe("UNRESOLVED_EVIDENCE");
    expect(await listFindings(pool, executionId)).toEqual([]);
  });

  it("reuses a persisted result instead of invoking the agent again when the graph re-runs", async () => {
    const executionId = await startExecution(alpha.id);
    let calls = 0;
    const agent = mockAgent(async (input, context) => {
      calls++;
      return documentCompletenessAgent.run(input, context);
    });
    const workflow = createReviewWorkflow(pool, { documentCompleteness: agent });

    await workflow.run(executionId);
    await workflow.run(executionId);

    expect(calls).toBe(1);
    expect((await findExecution(pool, executionId))?.agentRuns).toHaveLength(4);
    await expectParallelEvents(executionId, ALL_AGENTS_COMPLETED, COMPLETED_TAIL);
  });
});

describe("parallel analysis agents", () => {
  it("runs the other agents while one is slow, instead of waiting for it serially", async () => {
    const executionId = await startExecution(alpha.id);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const running = createReviewWorkflow(pool, { documentCompleteness: gated(documentCompletenessAgent, gate) }).run(executionId);

    try {
      await waitUntil(async () => {
        const statuses = await runStatuses(executionId);
        return statuses.identity_consistency === "completed" && statuses.risk_indicator === "completed";
      }, "identity and risk agents complete");
      expect((await runStatuses(executionId)).document_completeness).toBe("running");
    } finally {
      release();
      await running;
    }
    expect((await findExecution(pool, executionId))?.status).toBe("completed");
  });

  it("aggregates once, only after all three agents are terminal, even when one fails", async () => {
    const executionId = await startExecution(alpha.id);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const running = createReviewWorkflow(pool, {
      identityConsistency: gated(identityConsistencyAgent, gate),
      riskIndicator: {
        ...riskIndicatorAgent,
        run: async () => {
          throw new Error("Synthetic risk agent failure");
        },
      },
    }).run(executionId);

    try {
      await waitUntil(async () => {
        const statuses = await runStatuses(executionId);
        return statuses.document_completeness === "completed" && statuses.risk_indicator === "failed";
      }, "document agent completes and risk agent fails");
      expect((await runStatuses(executionId)).identity_consistency).toBe("running");
      expect(await eventTypes(executionId)).not.toContain("findings_aggregated");
      expect((await findExecution(pool, executionId))?.status).toBe("running");
    } finally {
      release();
      await running;
    }

    const { rows: events } = await pool.query(
      "SELECT sequence_number, event_type, payload FROM workflow_events WHERE execution_id = $1 ORDER BY sequence_number",
      [executionId],
    );
    const aggregated = events.filter((event) => event.event_type === "findings_aggregated");
    expect(aggregated).toHaveLength(1);
    const agentTerminal = events.filter((event) => ["agent_completed", "agent_failed"].includes(event.event_type));
    expect(agentTerminal).toHaveLength(3);
    for (const event of agentTerminal) expect(aggregated[0].sequence_number).toBeGreaterThan(event.sequence_number);
    expect(aggregated[0].payload.agents).toEqual([
      { agentId: "document_completeness", agentRunId: expect.any(String), status: "completed" },
      { agentId: "identity_consistency", agentRunId: expect.any(String), status: "completed" },
      { agentId: "risk_indicator", agentRunId: expect.any(String), status: "failed" },
    ]);

    expect((await findExecution(pool, executionId))?.status).toBe("waiting_for_review");
    expect(events.at(-1)).toMatchObject({
      event_type: "human_review_required",
      payload: { reasonCodes: ["REQUIRED_AGENT_FAILED"] },
    });
  });

  it("merges all three results into graph state and Postgres without lost updates", async () => {
    const executionId = await startExecution(charlie.id);
    // Hold every agent until all three have started, so their results and state updates land together.
    let started = 0;
    let releaseAll!: () => void;
    const allStarted = new Promise<void>((resolve) => (releaseAll = resolve));
    const together = <Input, Output>(agent: Agent<Input, Output>): Agent<Input, Output> => ({
      ...agent,
      run: async (input, context) => {
        if (++started === 3) releaseAll();
        await allStarted;
        return agent.run(input, context);
      },
    });

    await createReviewWorkflow(pool, {
      documentCompleteness: together(documentCompletenessAgent),
      identityConsistency: together(identityConsistencyAgent),
      riskIndicator: together(riskIndicatorAgent),
    }).run(executionId);

    expect(started).toBe(3);
    const summary = await findExecution(pool, executionId);
    expect(summary?.status).toBe("waiting_for_review");
    const runIds = Object.fromEntries(summary!.agentRuns.map((run) => [run.agentId, run.id]));

    const checkpoint = await (await createCheckpointer(pool)).getTuple({ configurable: { thread_id: executionId } });
    expect(checkpoint?.checkpoint.channel_values).toMatchObject({
      documentCompleteness: { agentRunId: runIds.document_completeness, status: "completed" },
      identityConsistency: { agentRunId: runIds.identity_consistency, status: "completed" },
      riskIndicator: { agentRunId: runIds.risk_indicator, status: "completed" },
      failedAgentIds: [],
    });

    const findings = await listFindings(pool, executionId);
    expect(findings.map((f) => `${f.agentId}:${f.code}`).sort()).toEqual([
      "document_completeness:MANDATORY_FIELD_EMPTY",
      "document_completeness:REQUIRED_DOCUMENT_MISSING",
      "identity_consistency:DATE_OF_BIRTH_MISMATCH",
      "risk_indicator:HIGH_RISK_JURISDICTION",
    ]);
    for (const finding of findings) expect(finding.agentRunId).toBe(runIds[finding.agentId]);
    await expectParallelEvents(executionId, ALL_AGENTS_COMPLETED, PAUSED_TAIL);
  });
});
