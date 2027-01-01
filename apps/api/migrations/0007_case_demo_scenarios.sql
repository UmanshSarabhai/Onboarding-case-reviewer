-- Set only by the seed, for the synthetic demo cases; the API cannot set either. NULL for every other case.
-- demo_scenario labels the case in the UI. demo_fault is a synthetic fault that only the deterministic stub model acts out.
ALTER TABLE cases ADD COLUMN demo_scenario text;
ALTER TABLE cases ADD COLUMN demo_fault text;
