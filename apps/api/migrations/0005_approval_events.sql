-- Human review decisions. Append-only (rows are inserted, never updated); UNIQUE allows one decision per execution.
CREATE TABLE approval_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL UNIQUE REFERENCES workflow_executions (id),
  reviewer_id text NOT NULL,
  action text NOT NULL,
  comments text,
  created_at timestamptz NOT NULL DEFAULT now()
);
