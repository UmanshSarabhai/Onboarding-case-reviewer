CREATE TABLE workflow_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases (id),
  case_snapshot jsonb NOT NULL,
  autonomy_mode text NOT NULL,
  status text NOT NULL,
  -- Incremented under the row lock to hand out per-execution event sequence numbers.
  last_event_sequence integer NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX workflow_executions_case_id_idx ON workflow_executions (case_id);

CREATE TABLE agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL REFERENCES workflow_executions (id),
  agent_id text NOT NULL,
  attempt integer NOT NULL,
  status text NOT NULL,
  agent_version text NOT NULL,
  prompt_version text NOT NULL,
  schema_version text NOT NULL,
  model text,
  input_snapshot jsonb NOT NULL,
  output jsonb,
  error jsonb,
  duration_ms integer,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (execution_id, agent_id, attempt)
);

CREATE TABLE findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL REFERENCES workflow_executions (id),
  agent_run_id uuid NOT NULL REFERENCES agent_runs (id),
  agent_id text NOT NULL,
  code text NOT NULL,
  severity text NOT NULL,
  description text NOT NULL,
  evidence_references jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX findings_execution_id_idx ON findings (execution_id);

CREATE TABLE workflow_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL REFERENCES workflow_executions (id),
  sequence_number integer NOT NULL,
  event_type text NOT NULL,
  agent_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (execution_id, sequence_number)
);
