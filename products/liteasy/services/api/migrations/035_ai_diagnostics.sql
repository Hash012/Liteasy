CREATE TABLE ai_diagnostic_events (
  subject_id text NOT NULL,
  event_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  retry_id uuid,
  origin text NOT NULL CHECK (origin IN ('server', 'desktop')),
  outcome text NOT NULL CHECK (outcome IN ('failed', 'recovered')),
  feature text NOT NULL,
  mode text NOT NULL,
  phase text NOT NULL,
  code text NOT NULL,
  trace_id text,
  http_status smallint CHECK (http_status BETWEEN 100 AND 599),
  client_version text,
  route text,
  occurred_at timestamptz NOT NULL,
  PRIMARY KEY (subject_id, event_id)
);

CREATE UNIQUE INDEX ai_diagnostics_server_attempt_idx
  ON ai_diagnostic_events (subject_id, mode, attempt_id)
  WHERE origin = 'server' AND outcome = 'failed' AND mode IN ('cloud', 'visualization');
CREATE INDEX ai_diagnostics_time_idx ON ai_diagnostic_events (occurred_at DESC, event_id);
CREATE INDEX ai_diagnostics_subject_time_idx ON ai_diagnostic_events (subject_id, occurred_at DESC);
CREATE INDEX ai_diagnostics_trace_idx ON ai_diagnostic_events (trace_id) WHERE trace_id IS NOT NULL;
CREATE INDEX ai_diagnostics_operation_idx ON ai_diagnostic_events (subject_id, mode, operation_id, retry_id, occurred_at);
CREATE INDEX ai_diagnostics_visualization_terminal_idx ON visualization_generation_requests (updated_at DESC)
  WHERE state = 'failed' OR (state = 'succeeded' AND terminal_reason = 'partial_generation_failed');

ALTER TABLE visualization_provider_invocations
  ADD COLUMN generation_request_id text CHECK (generation_request_id ~ '^[A-Za-z0-9._:-]{1,200}$');

CREATE INDEX ai_diagnostics_visualization_invocation_idx
  ON visualization_provider_invocations (subject_id, generation_request_id, started_at DESC)
  WHERE generation_request_id IS NOT NULL;
