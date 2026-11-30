CREATE TABLE cloud_model_platform_days (
  usage_day date PRIMARY KEY,
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cached_tokens bigint NOT NULL DEFAULT 0 CHECK (cached_tokens BETWEEN 0 AND input_tokens),
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  blocked boolean NOT NULL DEFAULT false
);

CREATE TABLE cloud_model_user_days (
  subject_id text NOT NULL,
  usage_day date NOT NULL,
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cached_tokens bigint NOT NULL DEFAULT 0 CHECK (cached_tokens BETWEEN 0 AND input_tokens),
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens >= 0),
  limit_tokens bigint CHECK (limit_tokens BETWEEN 0 AND 50000000),
  revision integer NOT NULL DEFAULT 0,
  PRIMARY KEY (subject_id, usage_day)
);

CREATE TABLE cloud_model_requests (
  request_id uuid PRIMARY KEY,
  subject_id text,
  source_key text,
  usage_day date NOT NULL REFERENCES cloud_model_platform_days(usage_day) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  active_until timestamptz NOT NULL,
  reserved_tokens bigint NOT NULL CHECK (reserved_tokens > 0),
  state text NOT NULL CHECK (state IN ('preflight', 'submitted', 'settled', 'released', 'pending'))
);

CREATE INDEX cloud_model_requests_subject ON cloud_model_requests (subject_id, created_at DESC);
CREATE INDEX cloud_model_requests_source ON cloud_model_requests (source_key, created_at DESC) WHERE source_key IS NOT NULL;
CREATE INDEX cloud_model_requests_created ON cloud_model_requests (created_at DESC);
CREATE INDEX cloud_model_requests_day ON cloud_model_requests (usage_day);
CREATE INDEX cloud_model_requests_active ON cloud_model_requests (active_until) WHERE state IN ('preflight', 'submitted');
