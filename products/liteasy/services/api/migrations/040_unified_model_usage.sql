CREATE TABLE cloud_model_statistics (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  started_at timestamptz NOT NULL
);

INSERT INTO cloud_model_statistics (started_at)
SELECT COALESCE(
  NULLIF(current_setting('liteasy.statistics_start', true), '')::timestamptz,
  (SELECT min(usage_day)::timestamp AT TIME ZONE 'Asia/Shanghai' FROM cloud_model_platform_days),
  clock_timestamp()
);

ALTER TABLE cloud_model_platform_days
  ADD COLUMN unclassified_tokens bigint NOT NULL DEFAULT 0 CHECK (unclassified_tokens >= 0),
  ADD COLUMN converted_tokens bigint NOT NULL DEFAULT 0 CHECK (converted_tokens >= 0),
  ADD COLUMN total_tokens bigint GENERATED ALWAYS AS (input_tokens + output_tokens + unclassified_tokens + converted_tokens) STORED;

ALTER TABLE cloud_model_user_days
  ADD COLUMN unclassified_tokens bigint NOT NULL DEFAULT 0 CHECK (unclassified_tokens >= 0),
  ADD COLUMN converted_tokens bigint NOT NULL DEFAULT 0 CHECK (converted_tokens >= 0),
  ADD COLUMN total_tokens bigint GENERATED ALWAYS AS (input_tokens + output_tokens + unclassified_tokens + converted_tokens) STORED;

ALTER TABLE cloud_model_requests
  ADD COLUMN chat_model_id text,
  ADD COLUMN visualization_invocation_id text,
  ADD COLUMN source_kind text NOT NULL DEFAULT 'chat' CHECK (source_kind IN ('chat', 'visualization')),
  ADD COLUMN reconciled_tokens bigint CHECK (reconciled_tokens >= 0);

CREATE UNIQUE INDEX cloud_model_requests_visualization_invocation ON cloud_model_requests(visualization_invocation_id)
  WHERE visualization_invocation_id IS NOT NULL;
CREATE INDEX cloud_model_requests_chat_active ON cloud_model_requests(chat_model_id)
  WHERE state IN ('preflight', 'submitted');
CREATE INDEX cloud_model_requests_pending ON cloud_model_requests(created_at DESC, request_id) WHERE state = 'pending';
CREATE INDEX cloud_model_user_days_rank ON cloud_model_user_days(usage_day, total_tokens DESC, subject_id)
  WHERE total_tokens > 0;

CREATE INDEX cloud_model_requests_visualization_open ON cloud_model_requests(created_at)
  WHERE source_kind = 'visualization' AND state IN ('preflight', 'submitted', 'pending');

CREATE TABLE cloud_model_legacy_reconciliations (
  request_id uuid PRIMARY KEY,
  usage_day date NOT NULL,
  verified_tokens bigint NOT NULL CHECK (verified_tokens >= 0),
  released_tokens bigint NOT NULL CHECK (released_tokens >= 0),
  reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE cloud_model_visualization_days (
  usage_day date PRIMARY KEY,
  total_tokens bigint NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  released_tokens bigint NOT NULL DEFAULT 0 CHECK (released_tokens >= 0)
);

CREATE TABLE cloud_model_user_totals (
  subject_id text PRIMARY KEY,
  total_tokens bigint NOT NULL CHECK (total_tokens >= 0)
);
CREATE INDEX cloud_model_user_totals_rank ON cloud_model_user_totals(total_tokens DESC, subject_id);

INSERT INTO cloud_model_user_totals
SELECT subject_id, sum(total_tokens) FROM cloud_model_user_days
WHERE usage_day >= (SELECT (started_at AT TIME ZONE 'Asia/Shanghai')::date FROM cloud_model_statistics)
  AND total_tokens > 0
GROUP BY subject_id;

CREATE TABLE cloud_model_directory_snapshot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  synced_at timestamptz NOT NULL
);

CREATE TABLE cloud_model_directory_accounts (
  subject_id text PRIMARY KEY,
  display_name text NOT NULL,
  registered_at timestamptz
);

UPDATE visualization_entitlements
SET allowed = true, explicit_requests_allowed = true,
    allowed_modalities = '["semantic_graph","circuit","physics_diagram","biology_structure","geometry_2d","function_plot","geometry_3d","physics_process","reaction_process","raster_illustration"]'::jsonb,
    revision = revision + 1, updated_at = now()
WHERE NOT allowed OR NOT explicit_requests_allowed OR
  NOT (allowed_modalities @> '["semantic_graph","circuit","physics_diagram","biology_structure","geometry_2d","function_plot","geometry_3d","physics_process","reaction_process","raster_illustration"]'::jsonb);
