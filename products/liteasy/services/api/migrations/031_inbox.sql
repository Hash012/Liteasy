ALTER TABLE platform_role_grants DROP CONSTRAINT platform_role_grants_role_check;
ALTER TABLE platform_role_grants ADD CONSTRAINT platform_role_grants_role_check
  CHECK (role IN ('platform_admin', 'developer_diagnostics', 'notification_publisher', 'feedback_operator'));

CREATE SEQUENCE inbox_publication_sequence;

CREATE TABLE inbox_notices (
  notice_id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  tag text NOT NULL CHECK (length(tag) BETWEEN 1 AND 40),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  audience text NOT NULL CHECK (audience IN ('all', 'selected')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'revoked')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  published_at timestamptz,
  published_sequence bigint UNIQUE,
  revoked_at timestamptz,
  CHECK ((status = 'draft') = (published_at IS NULL)),
  CHECK ((published_at IS NULL) = (published_sequence IS NULL)),
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);

CREATE TABLE inbox_notice_recipients (
  notice_id uuid NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id text NOT NULL,
  PRIMARY KEY (notice_id, subject_id)
);
CREATE INDEX inbox_notice_recipients_subject_idx ON inbox_notice_recipients (subject_id, notice_id);

CREATE TABLE inbox_notice_reads (
  notice_id uuid NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notice_id, subject_id)
);
CREATE INDEX inbox_notice_reads_subject_idx ON inbox_notice_reads (subject_id, notice_id);

CREATE TABLE inbox_feedback (
  feedback_id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  subject_id text NOT NULL,
  idempotency_key uuid NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution_note text CHECK (length(resolution_note) <= 2000),
  UNIQUE (subject_id, idempotency_key),
  CHECK ((status = 'pending') = (resolved_at IS NULL)),
  CHECK (status <> 'pending' OR resolution_note IS NULL)
);
CREATE INDEX inbox_feedback_subject_sequence_idx ON inbox_feedback (subject_id, sequence DESC);
CREATE INDEX inbox_feedback_subject_time_idx ON inbox_feedback (subject_id, created_at DESC);
CREATE INDEX inbox_feedback_status_sequence_idx ON inbox_feedback (status, sequence DESC);
