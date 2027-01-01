-- Tokens the attempt's model call used, as the provider reported them. NULL for deterministic agents and the stub.
ALTER TABLE agent_runs ADD COLUMN token_usage jsonb;
