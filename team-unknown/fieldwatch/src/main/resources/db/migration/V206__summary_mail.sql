-- One summary email per person and time of day. A row means it is dealt with, so a restart never sends it twice.
CREATE TABLE summary_mail (
  user_id  text NOT NULL,
  slot     timestamptz NOT NULL,              -- the time it was due, such as 19:00
  state    text NOT NULL CHECK (state IN ('PENDING','SENT','SKIPPED','FAILED')),
  until    timestamptz,                       -- flags raised up to here were counted. The next one goes on from there
  attempts int NOT NULL DEFAULT 0,
  retry_at timestamptz,
  PRIMARY KEY (user_id, slot));
