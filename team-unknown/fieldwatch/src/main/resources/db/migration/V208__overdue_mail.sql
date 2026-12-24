-- The last email about overdue flags to each person. An engine takes the row before it sends, so two engines never send the same one.
CREATE TABLE overdue_mail (
  tenant   text NOT NULL,
  campaign text NOT NULL,
  user_id  text NOT NULL,
  until    timestamptz,                       -- flags that were late by then have been in an email. Empty: none was sent yet
  attempts int NOT NULL,                      -- since the last email that was handed over
  retry_at timestamptz NOT NULL,              -- in real time. Before it, no engine tries again
  PRIMARY KEY (tenant, campaign, user_id));
