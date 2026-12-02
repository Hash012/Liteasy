ALTER TABLE inbox_notices ADD COLUMN show_on_startup INTEGER NOT NULL DEFAULT 0 CHECK (show_on_startup IN (0, 1));

CREATE INDEX inbox_startup_reminders_sequence_idx ON inbox_notices (published_sequence DESC)
  WHERE show_on_startup = 1 AND status = 'published';

CREATE TABLE inbox_notice_dismissals (
  notice_id TEXT NOT NULL REFERENCES inbox_notices(notice_id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  PRIMARY KEY (subject_id, notice_id)
);
