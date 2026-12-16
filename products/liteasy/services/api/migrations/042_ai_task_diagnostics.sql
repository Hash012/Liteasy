ALTER TABLE ai_diagnostic_events
  DROP CONSTRAINT ai_diagnostic_events_outcome_check,
  ADD CONSTRAINT ai_diagnostic_events_outcome_check CHECK (outcome IN
    ('failed','recovered','created','started','succeeded','cancelled')),
  ADD COLUMN capability text,
  ADD COLUMN duration_ms integer CHECK (duration_ms >= 0);

CREATE INDEX ai_task_diagnostics_operation_idx
  ON ai_diagnostic_events (subject_id, operation_id, phase, occurred_at DESC)
  WHERE capability IS NOT NULL;
