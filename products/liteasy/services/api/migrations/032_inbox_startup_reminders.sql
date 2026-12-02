ALTER TABLE inbox_notices
  ADD COLUMN show_on_startup boolean NOT NULL DEFAULT false,
  ADD COLUMN source text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin', 'cloud_model_quota'));

CREATE INDEX inbox_startup_reminders_sequence_idx ON inbox_notices (published_sequence DESC)
  WHERE show_on_startup AND status = 'published';

CREATE TABLE inbox_notice_dismissals (
  notice_id uuid NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id text NOT NULL,
  PRIMARY KEY (subject_id, notice_id)
);
