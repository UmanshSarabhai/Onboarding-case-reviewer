import type { ExecutionSummary, ReviewAction } from "@onboarding/contracts";
import { useState, type FormEvent } from "react";
import { submitReview } from "../../lib/api";

const ACTION_LABELS: Record<ReviewAction, string> = {
  approve: "Approve",
  reject: "Reject",
  request_more_information: "Request more information",
};

export function ReviewPanel({ execution, onRecorded }: { execution: ExecutionSummary; onRecorded: () => void }) {
  const [action, setAction] = useState<ReviewAction>("approve");
  const [comments, setComments] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decision = execution.reviewDecision;
  if (decision) {
    return (
      <section>
        <h3>Reviewer decision</h3>
        <dl>
          <div>
            <dt>Decision</dt>
            <dd>{ACTION_LABELS[decision.action]}</dd>
          </div>
          <div>
            <dt>Reviewer</dt>
            <dd>{decision.reviewerId}</dd>
          </div>
          <div>
            <dt>Comments</dt>
            <dd>{decision.comments ?? "None"}</dd>
          </div>
          <div>
            <dt>Recorded</dt>
            <dd>{new Date(decision.createdAt).toLocaleString()}</dd>
          </div>
        </dl>
        <p className="notice">
          This decision is a synthetic record only: no account was opened or refused and no banking system was called.
          {decision.action === "request_more_information" && " Start a new review once the case has been updated."}
        </p>
      </section>
    );
  }
  if (execution.status !== "waiting_for_review") return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    submitReview(execution.id, { action, reviewerId, comments: comments || undefined }).then(onRecorded, (e: Error) => {
      setError(e.message);
      setSubmitting(false);
    });
  };

  return (
    <section>
      <h3>Human review</h3>
      <p className="notice">
        A person must review this case before it can progress. Check the findings, recommendation, and policy evaluation,
        then record a decision. There is no sign-in in this prototype, so the reviewer ID is a free-text synthetic identifier.
      </p>
      <form onSubmit={submit}>
        <p>
          <label>
            Decision{" "}
            <select value={action} onChange={(e) => setAction(e.target.value as ReviewAction)}>
              {Object.entries(ACTION_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </p>
        <p>
          <label>
            Reviewer ID <input value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} required maxLength={100} />
          </label>
        </p>
        <p>
          <label>
            Comments
            <br />
            <textarea value={comments} onChange={(e) => setComments(e.target.value)} rows={3} cols={60} maxLength={2000} />
          </label>
        </p>
        <button type="submit" disabled={submitting}>
          {submitting ? "Recording…" : "Record decision"}
        </button>
      </form>
      {error && <p className="error">Could not record the decision: {error}</p>}
    </section>
  );
}
