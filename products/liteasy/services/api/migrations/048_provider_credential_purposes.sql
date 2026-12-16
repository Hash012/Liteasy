ALTER TABLE provider_connections ADD COLUMN purpose text NOT NULL DEFAULT 'llm'
  CHECK (purpose IN ('llm', 'image'));

-- Existing chat and structured routes retain their credentials. An image route
-- must be assigned a separately configured image credential before reactivation.
UPDATE visualization_provider_configs
   SET enabled = false, revision = revision + 1, updated_at = now()
 WHERE operations ? 'image_generation';

ALTER TABLE visualization_generation_requests
  ADD COLUMN failure_stage text CHECK (failure_stage IN ('sources', 'generate', 'validate', 'save')),
  ADD COLUMN failure_code text CHECK (failure_code IS NULL OR failure_code ~ '^[A-Za-z0-9._:-]{1,120}$');
