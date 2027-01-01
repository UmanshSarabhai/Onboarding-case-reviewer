import type { ServerResponse } from "node:http";
import type { WorkflowStatus } from "@onboarding/contracts";
import type pg from "pg";
import { findExecutionStatus, listEventsAfter } from "./execution.repository";

export interface StreamTimings {
  /** How often an open stream reads the event log for new events. */
  pollMs: number;
  /** How often a comment line is sent so proxies and the browser keep an idle connection open. */
  heartbeatMs: number;
}

export const DEFAULT_STREAM_TIMINGS: StreamTimings = { pollMs: 500, heartbeatMs: 15_000 };

/** The browser's EventSource waits this long before reconnecting with `Last-Event-ID`. */
const RECONNECT_MS = 2_000;

/** `waiting_for_review` stays open: a review decision resumes the workflow and appends more events. */
const OPEN_STATUSES: WorkflowStatus[] = ["initialising", "running", "waiting_for_review"];

/**
 * Streams the persisted events after `afterSequence` as server-sent events, with `id` = sequence number, then polls the
 * event log for new ones until the execution is terminal. It only reads, so a client that goes away never affects the
 * workflow. On a terminal status it sends an `end` event and closes, so the client knows not to reconnect.
 */
export function streamEvents(
  pool: pg.Pool,
  executionId: string,
  afterSequence: number,
  response: ServerResponse,
  timings: StreamTimings,
): { close: () => void } {
  let lastSent = afterSequence;
  let closed = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  response.write(`retry: ${RECONNECT_MS}\n\n`);
  const heartbeat = setInterval(() => response.write(": heartbeat\n\n"), timings.heartbeatMs);

  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(pollTimer);
    clearInterval(heartbeat);
    response.end();
  };
  response.on("close", close);

  const poll = async () => {
    try {
      // Status before events: the terminal event commits with the terminal status, so this read includes it.
      const status = await findExecutionStatus(pool, executionId);
      for (const event of await listEventsAfter(pool, executionId, lastSent)) {
        if (closed) return;
        response.write(`id: ${event.sequenceNumber}\ndata: ${JSON.stringify(event)}\n\n`);
        lastSent = event.sequenceNumber;
      }
      if (closed) return;
      if (!status || !OPEN_STATUSES.includes(status)) {
        response.write(`event: end\ndata: ${JSON.stringify({ status })}\n\n`);
        return close();
      }
    } catch (error) {
      // `lastSent` only moves after a write, so the next poll picks up where this one failed.
      console.error(`Event stream for execution ${executionId} could not read events:`, (error as Error).message);
    }
    if (!closed) pollTimer = setTimeout(poll, timings.pollMs);
  };
  void poll();

  return { close };
}
