-- One summary email per person and time of day. An engine takes the row before it sends, so two engines never send the same one.
CREATE TABLE summary_mail (
  tenant   text NOT NULL,
  campaign text NOT NULL,
  user_id  text NOT NULL,
  slot     timestamptz NOT NULL,              -- the time it was due, such as 19:00
  state    text NOT NULL CHECK (state IN ('PENDING','SENT','SKIPPED','FAILED')),
  until    timestamptz,                       -- flags raised up to here were counted. The next one goes on from there
  attempts int NOT NULL,
  retry_at timestamptz NOT NULL,              -- in real time. Before it, no engine tries a pending one again
  PRIMARY KEY (tenant, campaign, user_id, slot));
