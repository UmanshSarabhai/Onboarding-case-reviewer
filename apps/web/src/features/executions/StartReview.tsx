import type { AutonomyMode } from "@onboarding/contracts";
import { Play } from "lucide-react";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/forms";
import { useToast } from "../../components/ui/Toast";
import { startExecution } from "../../lib/api";

export const AUTONOMY_MODE_LABELS: Record<AutonomyMode, string> = {
  human_approval_required: "Human approval required",
  human_review_on_exception: "Human review only on exception",
};

export function StartReview({ caseId }: { caseId: string }) {
  const navigate = useNavigate();
  const toast = useToast();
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
        toast({ tone: "success", title: "Review started", description: AUTONOMY_MODE_LABELS[autonomyMode] });
        navigate(`/executions/${executionId}`);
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
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-2">
        <Select aria-label="Autonomy mode" value={autonomyMode} onChange={(e) => changeMode(e.target.value as AutonomyMode)} className="w-64">
          {Object.entries(AUTONOMY_MODE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <Button icon={Play} loading={starting} onClick={start}>
          {starting ? "Starting…" : "Start review"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="max-w-md text-right text-sm text-red-600">
          Could not start review: {error}
        </p>
      )}
    </div>
  );
}
