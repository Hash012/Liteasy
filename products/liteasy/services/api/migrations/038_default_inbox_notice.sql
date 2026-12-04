ALTER TABLE inbox_notices DROP CONSTRAINT inbox_notices_source_check;
ALTER TABLE inbox_notices ADD CONSTRAINT inbox_notices_source_check
  CHECK (source IN ('admin', 'cloud_model_quota', 'default_notice'));

CREATE TABLE inbox_default_notice (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  draft jsonb,
  active_notice_id uuid REFERENCES inbox_notices(notice_id),
  revision integer NOT NULL DEFAULT 0,
  next_scan_at timestamptz NOT NULL DEFAULT now(),
  scanned_at timestamptz,
  scan_result jsonb
);
INSERT INTO inbox_default_notice DEFAULT VALUES;

CREATE TABLE inbox_default_notice_deliveries (
  subject_id text PRIMARY KEY,
  notice_id uuid NOT NULL,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (notice_id, subject_id)
    REFERENCES inbox_notice_recipients(notice_id, subject_id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED
);
