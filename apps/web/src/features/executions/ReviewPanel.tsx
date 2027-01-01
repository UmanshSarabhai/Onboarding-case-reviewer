import type { ExecutionSummary, ReviewAction } from "@onboarding/contracts";
import { useState, type FormEvent } from "react";
import { Badge, type BadgeTone } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Card } from "../../components/ui/Card";
import { Field, Input, Select, Textarea } from "../../components/ui/forms";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { useToast } from "../../components/ui/Toast";
import { formatDateTime } from "../../lib/format";
import { submitReview } from "../../lib/api";
import { Detail, Details } from "./Details";

const ACTION_LABELS: Record<ReviewAction, string> = {
  approve: "Approve",
  reject: "Reject",
  request_more_information: "Request more information",
};

const ACTION_TONES: Record<ReviewAction, BadgeTone> = { approve: "green", reject: "red", request_more_information: "amber" };

export function ReviewPanel({ execution, onRecorded }: { execution: ExecutionSummary; onRecorded: () => void }) {
  const toast = useToast();
  const [action, setAction] = useState<ReviewAction>("approve");
  const [comments, setComments] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const decision = execution.reviewDecision;
  if (decision) {
    return (
      <Card title="Reviewer decision">
        <Details>
          <Detail label="Decision" wide>
            <Badge tone={ACTION_TONES[decision.action]}>{ACTION_LABELS[decision.action]}</Badge>
          </Detail>
          <Detail label="Reviewer" wide>
            {decision.reviewerId}
          </Detail>
          <Detail label="Comments" wide>
            {decision.comments ?? "None"}
          </Detail>
          <Detail label="Recorded" wide>
            {formatDateTime(decision.createdAt)}
          </Detail>
        </Details>
        <Callout className="mt-5">
          This decision is a synthetic record only: no account was opened or refused and no banking system was called.
          {decision.action === "request_more_information" && " Start a new review once the case has been updated."}
        </Callout>
      </Card>
    );
  }
  if (execution.status !== "waiting_for_review") return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    submitReview(execution.id, { action, reviewerId, comments: comments || undefined }).then(
      () => {
        toast({ tone: "success", title: "Decision recorded", description: ACTION_LABELS[action] });
        onRecorded();
      },
      (e: Error) => {
        setError(e.message);
        setSubmitting(false);
      },
    );
  };

  return (
    <Card title="Human review" actions={<StatusBadge status="waiting_for_review" />} className="ring-2 ring-amber-200">
      <p className="text-sm text-slate-600">
        A person must review this case before it can progress. Check the findings, recommendation, and policy evaluation,
        then record a decision. There is no sign-in in this prototype, so the reviewer ID is a free-text synthetic identifier.
      </p>
      <form onSubmit={submit} className="mt-5 space-y-4">
        <Field label="Decision">
          <Select value={action} onChange={(e) => setAction(e.target.value as ReviewAction)}>
            {Object.entries(ACTION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reviewer ID">
          <Input value={reviewerId} onChange={(e) => setReviewerId(e.target.value)} required maxLength={100} />
        </Field>
        <Field label="Comments">
          <Textarea value={comments} onChange={(e) => setComments(e.target.value)} rows={3} maxLength={2000} />
        </Field>
        {error && <Callout tone="error">Could not record the decision: {error}</Callout>}
        <Button type="submit" loading={submitting} className="w-full">
          {submitting ? "Recording…" : "Record decision"}
        </Button>
      </form>
    </Card>
  );
}
