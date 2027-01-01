import { WorkflowEventSchema, type WorkflowEvent } from "@onboarding/contracts";
import { useEffect, useState } from "react";

export type TraceConnection = "connecting" | "live" | "reconnecting" | "ended";

const REOPEN_DELAY_MS = 2000;

/**
 * Follows an execution's persisted event log over SSE, in sequence order. An event at or below the last sequence seen is
 * a duplicate and is dropped. After a dropped connection the browser reconnects with `Last-Event-ID`; if it gives up (for
 * example while the API is down), the stream is reopened with `?after=` the last sequence seen.
 */
export function useExecutionEvents(executionId: string) {
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [connection, setConnection] = useState<TraceConnection>("connecting");

  useEffect(() => {
    let lastSeen = 0;
    let source: EventSource | undefined;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    setEvents([]);
    setConnection("connecting");

    const open = () => {
      const current = new EventSource(`/api/executions/${executionId}/stream?after=${lastSeen}`);
      source = current;
      current.onopen = () => setConnection("live");
      current.onmessage = (message) => {
        const event = WorkflowEventSchema.parse(JSON.parse(message.data));
        if (event.sequenceNumber <= lastSeen) return;
        lastSeen = event.sequenceNumber;
        setEvents((seen) => [...seen, event]);
      };
      // The execution is terminal and every event has been sent, so there is nothing to reconnect for.
      current.addEventListener("end", () => {
        current.close();
        setConnection("ended");
      });
      current.onerror = () => {
        setConnection("reconnecting");
        if (current.readyState === EventSource.CLOSED) reopenTimer = setTimeout(open, REOPEN_DELAY_MS);
      };
    };
    open();

    return () => {
      clearTimeout(reopenTimer);
      source?.close();
    };
  }, [executionId]);

  return { events, connection };
}
