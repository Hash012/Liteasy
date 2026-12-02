CREATE INDEX visualization_generation_dashboard_idx
  ON visualization_generation_requests (created_at DESC, request_id DESC, subject_id DESC);
CREATE INDEX visualization_generation_artifact_results_idx
  ON visualization_generation_requests USING gin (result_artifact_ids);
CREATE INDEX visualization_invocation_dashboard_idx
  ON visualization_provider_invocations (started_at DESC, invocation_id DESC, subject_id DESC);
CREATE INDEX visualization_artifact_dashboard_idx
  ON visualization_artifacts (created_at DESC, artifact_id DESC, subject_id DESC);
