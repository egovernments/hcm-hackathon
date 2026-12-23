-- A rule version is never deleted and its content never changes. Only its status does, and we keep who decided it and why.
ALTER TABLE rule_version
  ADD COLUMN status        text NOT NULL DEFAULT 'REPLACED' CHECK (status IN ('DRAFT','ACTIVE','PAUSED','REPLACED','REJECTED')),
  ADD COLUMN proposed_by   text NOT NULL DEFAULT 'PERSON' CHECK (proposed_by IN ('PERSON','AI')),
  ADD COLUMN based_on      int,
  ADD COLUMN reason        text,
  ADD COLUMN created_by    text NOT NULL DEFAULT 'engine',
  ADD COLUMN created_at    timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN decided_by    text,
  ADD COLUMN decided_at    timestamptz,
  ADD COLUMN decision_note text;
-- The newest version of each rule is the one that runs today, or that is switched off.
UPDATE rule_version r SET status = CASE WHEN (r.body->>'enabled')::boolean THEN 'ACTIVE' ELSE 'PAUSED' END
  WHERE version = (SELECT max(version) FROM rule_version n WHERE n.rule_id = r.rule_id);
ALTER TABLE rule_version ALTER COLUMN status SET DEFAULT 'DRAFT';
CREATE UNIQUE INDEX rule_version_current ON rule_version (rule_id) WHERE status IN ('ACTIVE','PAUSED');

CREATE FUNCTION rule_version_keeps_its_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A rule version is never deleted'; END IF;
  IF (OLD.rule_id, OLD.version, OLD.body, OLD.proposed_by, OLD.based_on, OLD.reason, OLD.created_by, OLD.created_at)
     IS DISTINCT FROM (NEW.rule_id, NEW.version, NEW.body, NEW.proposed_by, NEW.based_on, NEW.reason, NEW.created_by, NEW.created_at) THEN
    RAISE EXCEPTION 'The content of a rule version never changes: save a new version';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rule_version_guard BEFORE UPDATE OR DELETE ON rule_version
  FOR EACH ROW EXECUTE FUNCTION rule_version_keeps_its_content();
