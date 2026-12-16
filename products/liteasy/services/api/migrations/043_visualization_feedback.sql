CREATE TABLE visualization_feedback (
  subject_id text NOT NULL,
  request_id text NOT NULL,
  artifact_id text NOT NULL,
  artifact_version text NOT NULL,
  modality text NOT NULL,
  action text NOT NULL CHECK (action IN ('helpful', 'incorrect_content', 'incorrect_relationship', 'display_issue', 'not_grounded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject_id, artifact_id, artifact_version, action),
  FOREIGN KEY (subject_id, artifact_id) REFERENCES visualization_artifacts ON DELETE CASCADE,
  FOREIGN KEY (subject_id, request_id) REFERENCES visualization_generation_requests ON DELETE CASCADE
);
