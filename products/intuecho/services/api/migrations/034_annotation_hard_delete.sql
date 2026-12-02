ALTER TABLE annotation_moderation_audit
  DROP CONSTRAINT annotation_moderation_audit_action_check,
  ADD CONSTRAINT annotation_moderation_audit_action_check
    CHECK (action IN ('withdraw', 'restore', 'delete'));

CREATE INDEX annotation_moderation_platform_delete_idx
  ON annotation_moderation_audit(annotation_id)
  WHERE action = 'delete' AND platform_public;
