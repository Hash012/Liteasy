SET LOCAL lock_timeout = '5s';

DROP TRIGGER annotations_require_target ON public.annotations;
CREATE CONSTRAINT TRIGGER annotations_require_target
AFTER INSERT OR UPDATE OF parent_annotation_id, share_to_plaza ON public.annotations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.validate_annotation_has_target();

DROP TRIGGER annotation_targets_preserve_requirement ON public.annotation_targets;
CREATE CONSTRAINT TRIGGER annotation_targets_preserve_requirement
AFTER DELETE ON public.annotation_targets
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.validate_annotation_has_target();
