ALTER TABLE cloud_model_requests
  ADD COLUMN capability text CHECK (capability IS NULL OR capability IN (
    'paper_variables', 'tree', 'ppt', 'thin_reading', 'mindmap', 'layered_graph',
    'comparison_table', 'visualization', 'assistant', 'quick_ask', 'other'
  ));

CREATE TABLE cloud_model_capability_days (
  usage_day date NOT NULL,
  capability text NOT NULL CHECK (capability IN (
    'paper_variables', 'tree', 'ppt', 'thin_reading', 'mindmap', 'layered_graph',
    'comparison_table', 'visualization', 'assistant', 'quick_ask', 'other', 'unknown_legacy'
  )),
  submitted_requests bigint NOT NULL DEFAULT 0 CHECK (submitted_requests >= 0),
  confirmed_requests bigint NOT NULL DEFAULT 0 CHECK (confirmed_requests >= 0),
  pending_requests bigint NOT NULL DEFAULT 0 CHECK (pending_requests >= 0),
  input_tokens bigint NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cached_tokens bigint NOT NULL DEFAULT 0 CHECK (cached_tokens >= 0),
  unclassified_tokens bigint NOT NULL DEFAULT 0 CHECK (unclassified_tokens >= 0),
  converted_tokens bigint NOT NULL DEFAULT 0 CHECK (converted_tokens >= 0),
  PRIMARY KEY (usage_day, capability)
);

CREATE INDEX cloud_model_requests_capability_day ON cloud_model_requests (usage_day, capability, state);

CREATE TABLE cloud_model_capability_statistics (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  available_from timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO cloud_model_capability_statistics(singleton) VALUES (true);

