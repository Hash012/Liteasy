ALTER TABLE provider_chat_models
  ADD COLUMN reasoning_effort text NOT NULL DEFAULT 'high'
  CHECK (reasoning_effort IN ('low', 'medium', 'high'));
