-- One accepted recommendation per execution. Rejected recommendation attempts stay in agent_runs only.
CREATE TABLE decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id uuid NOT NULL UNIQUE REFERENCES workflow_executions (id),
  agent_run_id uuid NOT NULL REFERENCES agent_runs (id),
  recommendation text NOT NULL,
  rationale text NOT NULL,
  unresolved_issues jsonb NOT NULL,
  cited_finding_ids jsonb NOT NULL,
  model text,
  prompt_version text NOT NULL,
  schema_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
