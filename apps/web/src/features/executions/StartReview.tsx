import type { AutonomyMode } from "@onboarding/contracts";
import { useRef, useState } from "react";
import { startExecution } from "../../lib/api";

export function StartReview({ caseId, onStarted }: { caseId: string; onStarted: (executionId: string) => void }) {
  const [autonomyMode, setAutonomyMode] = useState<AutonomyMode>("human_approval_required");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per intent to start: a double-click or a retry after an error reuses it, so the API starts one review.
  const idempotencyKey = useRef<string | null>(null);

  const start = () => {
    idempotencyKey.current ??= crypto.randomUUID();
    setStarting(true);
    setError(null);
    startExecution(caseId, autonomyMode, idempotencyKey.current).then(
      ({ executionId }) => {
        idempotencyKey.current = null;
        onStarted(executionId);
      },
      (e: Error) => {
        setError(e.message);
        setStarting(false);
      },
    );
  };

  const changeMode = (mode: AutonomyMode) => {
    // A different mode is a new intent, so it gets a new key.
    idempotencyKey.current = null;
    setAutonomyMode(mode);
  };

  return (
    <section>
      <h3>Review</h3>
      <label>
        Autonomy mode{" "}
        <select value={autonomyMode} onChange={(e) => changeMode(e.target.value as AutonomyMode)}>
          <option value="human_approval_required">Human approval required</option>
          <option value="human_review_on_exception">Human review only on exception</option>
        </select>
      </label>{" "}
      <button onClick={start} disabled={starting}>
        {starting ? "Starting…" : "Start review"}
      </button>
      {error && <p className="error">Could not start review: {error}</p>}
    </section>
  );
}
