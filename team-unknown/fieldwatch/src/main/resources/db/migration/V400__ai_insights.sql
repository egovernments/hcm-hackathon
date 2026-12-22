CREATE TABLE ai_run (                         -- one analysis of one district
  id bigserial PRIMARY KEY,
  scope_path text NOT NULL CHECK (scope_path LIKE '%/'),
  requested_by text NOT NULL,                 -- a user id, or 'schedule'
  status text NOT NULL CHECK (status IN ('RUNNING','DONE','FAILED')),
  source text CHECK (source IN ('CLAUDE','STANDARD')),
  facts_hash text, model text, input_tokens bigint, output_tokens bigint,
  kept int, dropped int,                      -- insights that passed or failed the engine's checks
  problem text,                               -- why Claude's answer was not used
  started_at timestamptz NOT NULL, finished_at timestamptz);
CREATE INDEX ai_run_scope ON ai_run (scope_path, id);

CREATE TABLE ai_insight (
  id bigserial PRIMARY KEY, run_id bigint NOT NULL REFERENCES ai_run,
  fingerprint text NOT NULL UNIQUE,           -- type|flag ids, so a rejected insight never comes back
  type text NOT NULL, priority int NOT NULL, confidence text NOT NULL,
  title text NOT NULL, summary text NOT NULL, likely_cause text NOT NULL,
  suggested_action text NOT NULL, coaching text NOT NULL,
  area_path text NOT NULL CHECK (area_path LIKE '%/'),  -- the smallest area that holds all its flags
  flag_ids bigint[] NOT NULL,                 -- no foreign key: other code may empty the flag table
  about_user text,                            -- a supervisor who may need support, never a field worker
  min_level int NOT NULL,                     -- lowest supervisor level that may see it
  source text NOT NULL CHECK (source IN ('CLAUDE','STANDARD')),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACCEPTED','REJECTED','REPLACED')),
  reason_code text, note text, decided_by text, decided_at timestamptz,
  created_at timestamptz NOT NULL);
CREATE INDEX ai_insight_area ON ai_insight (area_path text_pattern_ops, status);
