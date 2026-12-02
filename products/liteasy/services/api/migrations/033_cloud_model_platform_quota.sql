CREATE TABLE cloud_model_platform_quota (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  limit_tokens bigint NOT NULL CHECK (limit_tokens BETWEEN 0 AND 1000000000),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

INSERT INTO cloud_model_platform_quota (limit_tokens) VALUES (200000000);
