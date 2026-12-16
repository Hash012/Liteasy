ALTER TABLE ai_diagnostic_events
  ADD COLUMN task_stage text CHECK (task_stage IN ('sources', 'generate', 'validate', 'save', 'complete', 'authoring', 'repair'));
