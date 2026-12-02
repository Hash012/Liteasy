ALTER TABLE annotation_moderation_audit ADD COLUMN platform_public boolean;
ALTER TABLE annotation_tag_appeal_audit ADD COLUMN platform_public boolean;

CREATE INDEX annotations_admin_public_page_idx ON annotations(updated_at DESC, id DESC)
  WHERE visibility = 'public';
CREATE INDEX annotation_moderation_platform_page_idx ON annotation_moderation_audit(created_at DESC, id DESC)
  WHERE platform_public;
CREATE INDEX annotation_appeal_platform_page_idx ON annotation_tag_appeal_audit(created_at DESC, id DESC)
  WHERE platform_public;
