import type { WorkflowEvent } from "@onboarding/contracts";
import type { TraceConnection } from "./useExecutionEvents";

const CONNECTION_TEXT: Record<TraceConnection, string> = {
  connecting: "Connecting to the live trace…",
  live: "Live: events appear as they are recorded.",
  reconnecting: "Connection lost. Reconnecting, then catching up from the last event received…",
  ended: "The execution has finished. This is its full recorded trace.",
};

function details(payload: WorkflowEvent["payload"]) {
  return Object.entries(payload)
    .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(", ");
}

export function EventTimeline({ events, connection }: { events: WorkflowEvent[]; connection: TraceConnection }) {
  return (
    <section>
      <h3>Execution trace</h3>
      <p className="notice">
        {CONNECTION_TEXT[connection]} Closing this page does not stop the review.
      </p>
      {events.length === 0 ? (
        <p>No events yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Event</th>
              <th>Agent</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.sequenceNumber}>
                <td>{event.sequenceNumber}</td>
                <td>
                  {new Date(event.timestamp).toLocaleTimeString(undefined, {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                    fractionalSecondDigits: 3,
                  })}
                </td>
                <td>
                  <code>{event.type}</code>
                </td>
                <td>{event.agentId ?? "—"}</td>
                <td>{details(event.payload)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
