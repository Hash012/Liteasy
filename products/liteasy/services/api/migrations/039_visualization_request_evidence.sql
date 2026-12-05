ALTER TABLE visualization_generation_requests
  ADD COLUMN submitted_source jsonb,
  ADD COLUMN source_expires_at timestamptz;

CREATE INDEX visualization_generation_requests_source_expiry_idx
  ON visualization_generation_requests(source_expires_at) WHERE submitted_source IS NOT NULL;

ALTER TABLE visualization_artifact_sources
  ADD COLUMN source_kind text NOT NULL DEFAULT 'managed_pdf'
    CHECK (source_kind IN ('managed_pdf', 'user_supplied'));
