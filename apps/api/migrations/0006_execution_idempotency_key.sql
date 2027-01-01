-- The client's key for one start request. NULL for starts sent without a key; NULLs never conflict with each other.
ALTER TABLE workflow_executions ADD COLUMN idempotency_key text;
ALTER TABLE workflow_executions
  ADD CONSTRAINT workflow_executions_case_id_idempotency_key_key UNIQUE (case_id, idempotency_key);
