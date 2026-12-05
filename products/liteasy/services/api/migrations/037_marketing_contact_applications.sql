CREATE TABLE marketing_contact_applications (
  id uuid PRIMARY KEY,
  application jsonb NOT NULL,
  client_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  email_sent_at timestamptz
);

CREATE INDEX marketing_contact_created ON marketing_contact_applications (created_at);
CREATE INDEX marketing_contact_pending ON marketing_contact_applications (next_attempt_at) WHERE email_sent_at IS NULL;
