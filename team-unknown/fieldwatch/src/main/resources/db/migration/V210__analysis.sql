-- An analysis that a campaign manager starts by hand. data_until of the last completed one is the bookmark: the server time up to which all is read.
CREATE TABLE analysis (
  id            bigserial PRIMARY KEY,
  scope         text NOT NULL CHECK (scope IN ('NEW','ALL')),
  status        text NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','COMPLETED','PARTIAL','FAILED')),
  from_day      date NOT NULL,                -- the first campaign day it looks at
  data_from     timestamptz NOT NULL, data_until timestamptz NOT NULL,   -- campaign time, as HCM's server stamped the records
  new_records   bigint, workers int,
  tail_records  bigint,                       -- records of the last minutes, so the next one knows whether more of them came late
  days_done     int NOT NULL DEFAULT 0, days_total int NOT NULL DEFAULT 1,
  by_rule       jsonb NOT NULL DEFAULT '[]',
  problem_code  text, problem text,
  created_by    text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),   -- these are real time
  started_at    timestamptz, finished_at timestamptz,
  changed_at    timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX analysis_one_at_a_time ON analysis ((true)) WHERE status IN ('QUEUED','RUNNING');

ALTER TABLE flag ADD COLUMN analysis_id bigint;  -- the analysis that raised it. Null: the engine ran by itself
CREATE INDEX flag_analysis ON flag (analysis_id) WHERE analysis_id IS NOT NULL;
