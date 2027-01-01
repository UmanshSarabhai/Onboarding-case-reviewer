import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  CaseDetailSchema,
  StartExecutionResponseSchema,
  WorkflowEventListResponseSchema,
  WorkflowEventSchema,
  type AutonomyMode,
  type WorkflowEvent,
} from "@onboarding/contracts";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { buildApp } from "../src/app";
import { documentCompletenessAgent } from "../src/modules/agents/document/document-completeness.agent";
import { findCase } from "../src/modules/cases/case.repository";
import {
  appendEvent,
  createExecution,
  findExecutionStatus,
  listEventsAfter,
} from "../src/modules/executions/execution.repository";
import { createReviewWorkflow } from "../src/modules/orchestration/review-workflow";
import { withTransaction } from "../src/persistence/db";
import { createTestPool } from "./global-setup";
import { snapshotOf } from "./snapshot";

const FAST_STREAM = { pollMs: 50, heartbeatMs: 100 };

let pool: pg.Pool;
let app: ReturnType<typeof buildApp>;
let baseUrl: string;

beforeAll(async () => {
  pool = createTestPool(inject("testSchema"));
  app = buildApp(pool, { streamTimings: FAST_STREAM });
  baseUrl = await listen(app);
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

async function listen(testApp: ReturnType<typeof buildApp>) {
  await testApp.listen({ port: 0, host: "127.0.0.1" });
  return `http://127.0.0.1:${(testApp.server.address() as AddressInfo).port}`;
}

async function newExecution(reference: string, autonomyMode: AutonomyMode = "human_review_on_exception") {
  const snapshot = CaseDetailSchema.parse(await findCase(pool, snapshotOf(reference).id));
  return createExecution(pool, snapshot, autonomyMode);
}

/** Runs a review until the graph ends or pauses, and returns its execution ID. */
async function runReview(reference: string, autonomyMode: AutonomyMode) {
  const executionId = await newExecution(reference, autonomyMode);
  await createReviewWorkflow(pool).run(executionId);
  return executionId;
}

async function eventsOf(executionId: string, query = "") {
  const response = await app.inject({ method: "GET", url: `/api/executions/${executionId}/events${query}` });
  expect(response.statusCode).toBe(200);
  return WorkflowEventListResponseSchema.parse(response.json());
}

async function waitUntil(condition: () => Promise<boolean>, description: string) {
  for (let i = 0; i < 150; i++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting until ${description}`);
}

function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  const agent = {
    ...documentCompletenessAgent,
    run: async (...args: Parameters<typeof documentCompletenessAgent.run>) => {
      await opened;
      return documentCompletenessAgent.run(...args);
    },
  };
  return { agent, release };
}

/** One server-sent event block: its fields (`id`, `event`, `data`, `retry`) or a `comment`. */
type Frame = Record<string, string>;

async function* readFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
      const frame: Frame = {};
      for (const line of buffer.slice(0, end).split("\n")) {
        const colon = line.indexOf(":");
        if (colon === 0) frame.comment = line.slice(1).trim();
        else frame[line.slice(0, colon)] = line.slice(colon + 1).trimStart();
      }
      buffer = buffer.slice(end + 2);
      yield frame;
    }
  }
}

async function openStream(url: string, executionId: string, options: { query?: string; lastEventId?: string } = {}) {
  const controller = new AbortController();
  const response = await fetch(`${url}/api/executions/${executionId}/stream${options.query ?? ""}`, {
    headers: options.lastEventId === undefined ? {} : { "last-event-id": options.lastEventId },
    signal: controller.signal,
  });
  const frames = response.ok ? readFrames(response.body!) : undefined;
  return {
    response,
    /** Reads frames until one matches, and returns every frame read, the match included. */
    async readUntil(match: (frame: Frame) => boolean) {
      const read: Frame[] = [];
      for (;;) {
        const { value, done } = await frames!.next();
        if (done) throw new Error(`Stream ended before the expected frame; read ${JSON.stringify(read)}`);
        read.push(value);
        if (match(value)) return read;
      }
    },
    async ended() {
      return (await frames!.next()).done;
    },
    disconnect: () => controller.abort(),
  };
}

const isEnd = (frame: Frame) => frame.event === "end";

function eventsIn(frames: Frame[]): WorkflowEvent[] {
  return frames
    .filter((frame) => frame.id !== undefined)
    .map((frame) => {
      const event = WorkflowEventSchema.parse(JSON.parse(frame.data!));
      expect(event.sequenceNumber).toBe(Number(frame.id));
      return event;
    });
}

const sequence = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe("event sequence numbers", () => {
  it("are ordered and unique under concurrent writers, and a reader only ever sees a gap-free prefix", async () => {
    const executionId = await newExecution("SYN-0002");
    const WRITERS = 30;
    const writerPool = createTestPool(inject("testSchema"));
    const readerPool = createTestPool(inject("testSchema"));
    let writing = true;
    const reads: number[][] = [];
    const reader = (async () => {
      while (writing) reads.push((await listEventsAfter(readerPool, executionId, 0)).map((e) => e.sequenceNumber));
    })();
    try {
      await Promise.all(
        Array.from({ length: WRITERS }, (_, writer) =>
          withTransaction(writerPool, async (client) => {
            await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
            await appendEvent(client, executionId, "agent_started", { writer });
            // Holding the transaction open after taking a number makes the other writers queue on the row lock.
            await new Promise((resolve) => setTimeout(resolve, Math.random() * 20));
          }),
        ),
      );
      writing = false;
      await reader;

      const events = await listEventsAfter(pool, executionId, 0);
      expect(events.map((e) => e.sequenceNumber)).toEqual(sequence(1, WRITERS));
      expect(events.map((e) => e.payload.writer).sort((a, b) => Number(a) - Number(b))).toEqual(sequence(0, WRITERS - 1));
      const { rows } = await pool.query("SELECT last_event_sequence FROM workflow_executions WHERE id = $1", [executionId]);
      expect(rows[0].last_event_sequence).toBe(WRITERS);

      expect(reads.length).toBeGreaterThan(1);
      for (const [i, read] of reads.entries()) {
        expect(read).toEqual(sequence(1, read.length));
        if (i > 0) expect(read.length).toBeGreaterThanOrEqual(reads[i - 1]!.length);
      }
    } finally {
      writing = false;
      await reader.catch(() => {});
      await writerPool.end();
      await readerPool.end();
    }
  });
});

describe("GET /api/executions/:executionId/events", () => {
  it("returns the persisted events after a sequence number, in order", async () => {
    const executionId = await runReview("SYN-0001", "human_review_on_exception");

    const all = await eventsOf(executionId);
    expect(all.map((e) => e.sequenceNumber)).toEqual(sequence(1, all.length));
    expect(all[0]).toMatchObject({ executionId, type: "execution_started" });
    expect(all.at(-1)).toMatchObject({ type: "execution_completed", payload: { status: "completed" } });
    expect(all.find((e) => e.type === "agent_started")?.agentId).toBeDefined();

    expect(await eventsOf(executionId, "?after=3")).toEqual(all.slice(3));
    expect(await eventsOf(executionId, `?after=${all.length}`)).toEqual([]);
  });

  it("validates the request", async () => {
    const executionId = await newExecution("SYN-0002");
    for (const url of [
      `/api/executions/${executionId}/events?after=-1`,
      `/api/executions/${executionId}/events?after=abc`,
      "/api/executions/not-a-uuid/events",
    ]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(400);
    }
    expect((await app.inject({ method: "GET", url: `/api/executions/${randomUUID()}/events` })).statusCode).toBe(404);
  });
});

describe("GET /api/executions/:executionId/stream", () => {
  it("streams events live with their sequence numbers as ids, sends heartbeats, and ends when the execution is terminal", async () => {
    const { agent, release } = gate();
    const gatedApp = buildApp(pool, { agents: { documentCompleteness: agent }, streamTimings: FAST_STREAM });
    try {
      const url = await listen(gatedApp);
      // Nothing in Fastify or Node cuts off a long-lived response.
      expect(gatedApp.server.requestTimeout).toBe(0);
      expect(gatedApp.server.timeout).toBe(0);
      const start = await fetch(`${url}/api/cases/${snapshotOf("SYN-0001").id}/executions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ autonomyMode: "human_review_on_exception" }),
      });
      const { executionId } = StartExecutionResponseSchema.parse(await start.json());

      const stream = await openStream(url, executionId);
      expect(stream.response.status).toBe(200);
      expect(stream.response.headers.get("content-type")).toBe("text/event-stream");
      const beforeRelease = await stream.readUntil((frame) => frame.id === "1");
      expect(beforeRelease[0]).toEqual({ retry: "2000" });
      // The document agent is still held, so the execution is running while these arrive.
      const whileHeld = await stream.readUntil((frame) => frame.comment === "heartbeat");
      expect(await findExecutionStatus(pool, executionId)).toBe("running");

      release();
      const rest = await stream.readUntil(isEnd);
      expect(JSON.parse(rest.at(-1)!.data!)).toEqual({ status: "completed" });
      expect(await stream.ended()).toBe(true);

      const streamed = eventsIn([...beforeRelease, ...whileHeld, ...rest]);
      expect(streamed).toEqual(await eventsOf(executionId));
      expect(streamed.at(-1)?.type).toBe("execution_completed");
    } finally {
      release();
      await gatedApp.close();
    }
  });

  it("resumes after Last-Event-ID, or the `after` query, without repeating events", async () => {
    // The review pauses; recording a decision finishes it, so the streams below end on their own.
    const executionId = await runReview("SYN-0003", "human_review_on_exception");
    await app.inject({
      method: "POST",
      url: `/api/executions/${executionId}/review`,
      payload: { action: "reject", reviewerId: "synthetic-reviewer-09" },
    });
    const all = await eventsOf(executionId);

    // The header wins over `after`, as when an EventSource reconnects to a URL that still carries its first position.
    const resumed = await openStream(baseUrl, executionId, { query: "?after=1", lastEventId: "4" });
    expect(eventsIn(await resumed.readUntil(isEnd))).toEqual(all.slice(4));

    const fromQuery = await openStream(baseUrl, executionId, { query: "?after=4" });
    expect(eventsIn(await fromQuery.readUntil(isEnd))).toEqual(all.slice(4));

    const upToDate = await openStream(baseUrl, executionId, { lastEventId: String(all.length) });
    expect(eventsIn(await upToDate.readUntil(isEnd))).toEqual([]);

    expect((await openStream(baseUrl, executionId, { lastEventId: "x" })).response.status).toBe(400);
    expect((await openStream(baseUrl, randomUUID())).response.status).toBe(404);
  });

  it("stays open while the execution waits for review, then delivers the decision and completion", async () => {
    const executionId = await runReview("SYN-0001", "human_approval_required");

    const stream = await openStream(baseUrl, executionId);
    const replayed = eventsIn(await stream.readUntil((frame) => frame.data?.includes("human_review_required") ?? false));
    expect(replayed.at(-1)?.type).toBe("human_review_required");
    const idle = await stream.readUntil((frame) => frame.comment === "heartbeat");
    expect(idle.filter(isEnd)).toEqual([]);

    const review = await fetch(`${baseUrl}/api/executions/${executionId}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "approve", reviewerId: "synthetic-reviewer-10" }),
    });
    expect(review.status).toBe(201);

    const after = await stream.readUntil(isEnd);
    expect(eventsIn(after).map((e) => e.type)).toEqual(["human_decision_recorded", "execution_completed"]);
    expect(JSON.parse(after.at(-1)!.data!)).toEqual({ status: "completed_with_manual_review" });
    expect([...replayed, ...eventsIn(after)]).toEqual(await eventsOf(executionId));
  });

  it("does not cancel the workflow when the client disconnects, and a reconnect replays only what was missed", async () => {
    const { agent, release } = gate();
    const gatedApp = buildApp(pool, { agents: { documentCompleteness: agent }, streamTimings: FAST_STREAM });
    try {
      const url = await listen(gatedApp);
      const start = await gatedApp.inject({
        method: "POST",
        url: `/api/cases/${snapshotOf("SYN-0001").id}/executions`,
        payload: { autonomyMode: "human_review_on_exception" },
      });
      const { executionId } = StartExecutionResponseSchema.parse(start.json());

      const first = await openStream(url, executionId);
      const seen = eventsIn(await first.readUntil((frame) => frame.id === "1"));
      first.disconnect();

      release();
      await waitUntil(async () => (await findExecutionStatus(pool, executionId)) === "completed", "the review completes");

      const lastSeen = seen.at(-1)!.sequenceNumber;
      const second = await openStream(url, executionId, { query: "?after=0", lastEventId: String(lastSeen) });
      const missed = eventsIn(await second.readUntil(isEnd));
      expect(missed[0]?.sequenceNumber).toBe(lastSeen + 1);

      const combined = [...seen, ...missed];
      expect(combined.map((e) => e.sequenceNumber)).toEqual(sequence(1, combined.length));
      expect(combined).toEqual(await eventsOf(executionId));
      expect(combined.at(-1)).toMatchObject({ type: "execution_completed", payload: { status: "completed" } });
    } finally {
      release();
      await gatedApp.close();
    }
  });
});
