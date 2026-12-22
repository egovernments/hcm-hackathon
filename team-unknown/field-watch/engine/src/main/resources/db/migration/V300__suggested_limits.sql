-- Who approved a rule version, and why. Empty for versions that come from rules.yaml.
ALTER TABLE rule_version ADD COLUMN approved_by text, ADD COLUMN approved_at timestamptz, ADD COLUMN note text;
ALTER TABLE suggestion ADD COLUMN created_at timestamptz, ADD COLUMN decision_note text;
ALTER TABLE suggestion ADD CONSTRAINT suggestion_decision_check CHECK (decision IN ('APPROVE','REJECT'));
