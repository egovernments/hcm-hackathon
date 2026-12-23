-- The order in which the AI agent suggests to look at new flags. It never changes the flag itself.
CREATE TABLE flag_order (
  flag_id     bigint PRIMARY KEY,              -- no foreign key: other code may empty the flag table
  tenant      text NOT NULL,
  campaign    text NOT NULL,
  look        text NOT NULL,                   -- the masked flag. Flags that look the same get the same answer
  priority    text NOT NULL CHECK (priority IN ('FIRST','NORMAL','LATER')),
  because     text[] NOT NULL,
  assessed_at timestamptz NOT NULL);
CREATE INDEX flag_order_look ON flag_order (tenant, campaign, look);

-- What was normal in a finished campaign: two numbers for each pattern. The next campaign of the same state compares with them.
CREATE TABLE usual_day (
  tenant      text NOT NULL,
  campaign    text NOT NULL,
  pattern_id  text NOT NULL,
  usual       int NOT NULL,                    -- the middle value of all worker days
  usual_high  int NOT NULL,                    -- 95 of 100 worker days were not above it
  worker_days int NOT NULL,
  saved_at    timestamptz NOT NULL,
  PRIMARY KEY (tenant, campaign, pattern_id));

-- Advice for the start of a campaign day, from the records of the day before.
CREATE TABLE day_advice_run (
  id            bigserial PRIMARY KEY,
  tenant        text NOT NULL,
  campaign      text NOT NULL,
  for_day       date NOT NULL,
  from_day      date,                          -- empty on the first campaign day
  compared_with text CHECK (compared_with IN ('LAST_CAMPAIGN','OTHER_AREAS')),
  sent          text,                          -- exactly what the AI was given, one JSON text for each call
  problem       text,
  created_at    timestamptz NOT NULL,
  UNIQUE (tenant, campaign, for_day));
CREATE TABLE day_advice (
  id        bigserial PRIMARY KEY,
  run_id    bigint NOT NULL REFERENCES day_advice_run ON DELETE CASCADE,
  area_path text NOT NULL CHECK (area_path LIKE '%/'),
  title     text NOT NULL, message text NOT NULL, step text NOT NULL,
  source    text NOT NULL CHECK (source IN ('AI','STANDARD')));
CREATE INDEX day_advice_area ON day_advice (run_id, area_path text_pattern_ops);
