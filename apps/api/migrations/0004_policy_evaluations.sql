-- One policy evaluation per execution. decision_id is null when no recommendation was accepted.
CREATE TABLE policy_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL UNIQUE REFERENCES workflow_executions (id),
  decision_id uuid REFERENCES decisions (id),
  policy_version text NOT NULL,
  requires_human_review boolean NOT NULL,
  reason_codes jsonb NOT NULL,
  synthetic_outcome text,
  evaluated_at timestamptz NOT NULL
);
