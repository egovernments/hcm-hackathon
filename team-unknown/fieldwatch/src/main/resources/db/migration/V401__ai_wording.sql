CREATE TABLE ai_wording (                     -- why a flag was raised, in Claude's words
  flag_id bigint PRIMARY KEY,                 -- no foreign key: other code may empty the flag table
  facts_hash text NOT NULL,                   -- new evidence gives a new hash, and then a new text
  text text,                                  -- empty when the engine refused Claude's text
  model text NOT NULL, created_at timestamptz NOT NULL);
