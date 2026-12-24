-- Every campaign starts with the default rules. A rule version now belongs to one of three places:
--   the defaults (tenant and campaign empty), from rules.yaml;
--   a state (campaign empty), from the state's MDMS;
--   one campaign, made by a person or accepted from a suggestion. It never changes another campaign.
-- A campaign runs its own version of a rule, else its state's, else the default.
ALTER TABLE rule_version
  ADD COLUMN tenant   text NOT NULL DEFAULT '',
  ADD COLUMN campaign text NOT NULL DEFAULT '';

-- A rule accepted from a suggestion belongs to the campaign it was learned in.
UPDATE rule_version v SET tenant = m.tenant, campaign = m.learned_from
  FROM rule_memory m
  WHERE m.accepted AND m.rule_id = v.rule_id AND (m.rule ->> 'version')::int = v.version AND v.created_by <> 'engine';
-- A state's rules from MDMS belong to the state. Only one state ran on one database before, so it is the state of its flags.
UPDATE rule_version SET tenant = coalesce((SELECT min(tenant) FROM flag), '')
  WHERE reason LIKE 'From MDMS%' AND tenant = '';

-- One current version of a rule in each place, not in the whole table.
DROP INDEX rule_version_current;
CREATE UNIQUE INDEX rule_version_current ON rule_version (rule_id, tenant, campaign) WHERE status IN ('ACTIVE', 'PAUSED');

-- The default that a campaign's own version replaced runs again for every other campaign.
UPDATE rule_version r SET status = CASE WHEN (r.body ->> 'enabled')::boolean THEN 'ACTIVE' ELSE 'PAUSED' END
  WHERE r.status = 'REPLACED'
    AND r.version = (SELECT max(n.version) FROM rule_version n WHERE n.rule_id = r.rule_id AND n.tenant = r.tenant AND n.campaign = r.campaign)
    AND r.campaign = ''
    AND NOT EXISTS (SELECT 1 FROM rule_version c WHERE c.rule_id = r.rule_id AND c.tenant = r.tenant AND c.campaign = r.campaign
                    AND c.status IN ('ACTIVE', 'PAUSED'));


-- Where a version belongs never changes either.
CREATE OR REPLACE FUNCTION rule_version_keeps_its_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'A rule version is never deleted'; END IF;
  IF (OLD.rule_id, OLD.version, OLD.body, OLD.proposed_by, OLD.based_on, OLD.reason, OLD.created_by, OLD.created_at, OLD.tenant, OLD.campaign)
     IS DISTINCT FROM (NEW.rule_id, NEW.version, NEW.body, NEW.proposed_by, NEW.based_on, NEW.reason, NEW.created_by, NEW.created_at, NEW.tenant, NEW.campaign) THEN
    RAISE EXCEPTION 'The content of a rule version never changes: save a new version';
  END IF;
  RETURN NEW;
END $$;

-- What a campaign learned is offered to the next campaigns of the same type (HCM's project type, such as MR-DN or AZT), never switched on.
ALTER TABLE rule_memory
  ADD COLUMN campaign_type text  NOT NULL DEFAULT '',
  ADD COLUMN options       jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN evidence      jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN in_areas      jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN reason        text;

ALTER TABLE rule_suggestion DROP CONSTRAINT rule_suggestion_source_check;
ALTER TABLE rule_suggestion ADD CONSTRAINT rule_suggestion_source_check CHECK (source IN ('AI', 'STANDARD', 'EARLIER'));
ALTER TABLE rule_suggestion
  ADD COLUMN learned_from  text,
  ADD COLUMN campaign_type text NOT NULL DEFAULT '';
