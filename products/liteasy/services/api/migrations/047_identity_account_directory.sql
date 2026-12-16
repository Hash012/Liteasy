CREATE TABLE identity_directory_accounts (
  subject_id text PRIMARY KEY,
  email text,
  email_verified boolean NOT NULL,
  nickname text,
  enabled boolean NOT NULL,
  created_at timestamptz
);

CREATE INDEX identity_directory_accounts_registration
  ON identity_directory_accounts (created_at DESC NULLS LAST, subject_id ASC);

DELETE FROM cloud_model_directory_snapshot;
