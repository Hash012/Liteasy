CREATE TABLE provider_credentials (
  reference text PRIMARY KEY CHECK (reference ~ '^[a-z0-9][a-z0-9._:-]{0,159}$'),
  ciphertext bytea,
  nonce bytea NOT NULL CHECK (octet_length(nonce) = 12),
  auth_tag bytea NOT NULL CHECK (octet_length(auth_tag) = 16),
  encryption_version integer NOT NULL CHECK (encryption_version = 1),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE provider_credential_imports (
  import_id text PRIMARY KEY,
  key_check text NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE provider_connections (
  reference text NOT NULL REFERENCES provider_credentials(reference),
  origin text NOT NULL,
  base_url text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (reference, origin)
);

CREATE TABLE provider_chat_models (
  model_id text PRIMARY KEY,
  reference text NOT NULL,
  origin text NOT NULL,
  model text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  tested_credential_revision bigint,
  revision bigint NOT NULL DEFAULT 1,
  FOREIGN KEY (reference, origin) REFERENCES provider_connections(reference, origin)
);

CREATE UNIQUE INDEX provider_chat_model_active ON provider_chat_models(enabled) WHERE enabled;
