-- Flags that belong together, so a supervisor decides once. The flag table and its rules stay as they are.
CREATE TABLE flag_case (
  id            bigserial PRIMARY KEY,
  tenant        text NOT NULL,
  campaign      text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('AREA','WORKER')),
  group_key     text NOT NULL,               -- AREA: rule|area|day. WORKER: worker|area
  rule_id       text,                        -- AREA only
  worker_ref    text,                        -- WORKER only
  area_path     text NOT NULL CHECK (area_path LIKE '%/'),
  day           date,                        -- AREA only
  review_due_at timestamptz NOT NULL,
  close_due_at  timestamptz NOT NULL,
  started_at    timestamptz,                 -- first decision. After it no flag joins
  created_at    timestamptz NOT NULL);
-- One case at a time collects flags for the same key.
CREATE UNIQUE INDEX flag_case_collecting ON flag_case (tenant, campaign, kind, group_key) WHERE started_at IS NULL;
CREATE INDEX flag_case_area ON flag_case (tenant, area_path text_pattern_ops);

CREATE TABLE flag_case_item (
  flag_id      bigint PRIMARY KEY,           -- no foreign key: other code and tests empty the flag table
  case_id      bigint NOT NULL REFERENCES flag_case ON DELETE CASCADE,
  added_at     timestamptz NOT NULL,
  taken_out_at timestamptz, taken_out_by text);  -- stays here, so the flag is not grouped again
CREATE INDEX flag_case_item_case ON flag_case_item (case_id);

-- Shows in a flag's history that the step was one decision for a whole case.
ALTER TABLE flag_event ADD COLUMN case_id bigint;
