-- The end-of-campaign analysis. The first two tables are one campaign's own: another campaign never reads them.
CREATE TABLE rule_learning_run (
  id          bigserial PRIMARY KEY,
  tenant      text NOT NULL,
  campaign    text NOT NULL,
  status      text NOT NULL CHECK (status IN ('RUNNING','DONE','FAILED')),
  started_by  text NOT NULL,
  started_at  timestamptz NOT NULL,
  finished_at timestamptz,
  days        int NOT NULL DEFAULT 0,          -- campaign days counted so far
  worker_days int NOT NULL DEFAULT 0,
  suggested   int NOT NULL DEFAULT 0,
  duplicates  jsonb NOT NULL DEFAULT '[]',     -- left out, and which rule already covers them
  source      text CHECK (source IN ('AI','STANDARD')),
  brief       text,                            -- exactly what the AI was given. Empty when nothing was sent
  problem     text);
-- One analysis of a campaign at a time.
CREATE UNIQUE INDEX rule_learning_run_one ON rule_learning_run (tenant, campaign) WHERE status = 'RUNNING';

CREATE TABLE rule_suggestion (
  id           bigserial PRIMARY KEY,
  tenant       text NOT NULL,
  campaign     text NOT NULL,                 -- the campaign it was learned from
  rule_id      text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('NEW_RULE','CHANGE_LIMIT')),
  rule         jsonb NOT NULL,                -- the rule as it will run, with the chosen limit
  limit_now    int,                           -- empty for a new rule
  limit_value  int NOT NULL,
  options      jsonb NOT NULL,                -- the limits to choose from, and what each would have done
  reason       text NOT NULL,
  source       text NOT NULL CHECK (source IN ('AI','STANDARD')),
  status       text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED')),
  created_at   timestamptz NOT NULL,
  decided_by   text, decided_at timestamptz, note text);
-- Never two open or accepted suggestions for one rule in one campaign.
CREATE UNIQUE INDEX rule_suggestion_once ON rule_suggestion (tenant, campaign, rule_id) WHERE status <> 'REJECTED';

-- What campaigns of the same state share: the decision and the rule. No counts, notes, people, areas or AI brief.
CREATE TABLE rule_memory (
  id           bigserial PRIMARY KEY,
  tenant       text NOT NULL,
  learned_from text NOT NULL,                 -- campaign number
  rule_id      text NOT NULL,
  rule         jsonb NOT NULL,
  limit_value  int NOT NULL,
  accepted     boolean NOT NULL,
  decided_at   timestamptz NOT NULL);
