-- The distributors of a demo team, by pseudonym. While this has rows, flags are raised only for them. db/demo-team.sql fills it.
CREATE TABLE team_worker (
  user_id    text PRIMARY KEY,
  worker_ref text NOT NULL UNIQUE,
  area_path  text NOT NULL CHECK (area_path LIKE '%/'));   -- the worker's health facility
