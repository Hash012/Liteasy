ALTER TABLE agent_artifacts
  DROP CONSTRAINT agent_artifacts_artifact_type_check,
  ADD CONSTRAINT agent_artifacts_artifact_type_check CHECK (
    artifact_type IN ('comparison_table', 'layered_graph', 'mindmap', 'ppt', 'thin_reading', 'tree', 'paper_variables')
  );
