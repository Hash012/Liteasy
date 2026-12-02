ALTER TABLE platform_role_assignments RENAME TO platform_role_assignments_before_inbox;
CREATE TABLE platform_role_assignments (
  owner_key TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('platform_admin', 'developer_diagnostics', 'notification_publisher', 'feedback_operator')),
  environment TEXT NOT NULL CHECK (environment IN ('development', 'staging', 'production')),
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  PRIMARY KEY (owner_key, role, environment)
);
INSERT INTO platform_role_assignments SELECT * FROM platform_role_assignments_before_inbox;
DROP TABLE platform_role_assignments_before_inbox;

CREATE TABLE inbox_notices (
  sequence INTEGER PRIMARY KEY,
  notice_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  tag TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  published_at TEXT,
  published_sequence INTEGER UNIQUE,
  revoked_at TEXT
);
CREATE TABLE inbox_notice_recipients (
  notice_id TEXT NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  PRIMARY KEY (notice_id, subject_id)
);
CREATE TABLE inbox_notice_reads (
  notice_id TEXT NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notice_id, subject_id)
);
CREATE TABLE inbox_feedback (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id TEXT NOT NULL UNIQUE,
  subject_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolution_note TEXT,
  UNIQUE (subject_id, idempotency_key)
);
