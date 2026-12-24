-- A penalty for the field supervisor who let a flag pass its time limit. One per flag, and never for a worker.
CREATE TABLE penalty (
  id            bigserial PRIMARY KEY,
  flag_id       bigint NOT NULL UNIQUE,      -- no foreign key: other code and tests empty the flag table
  supervisor_id text NOT NULL,
  given_by      text NOT NULL,
  given_at      timestamptz NOT NULL,        -- campaign time
  comments      text CHECK (char_length(comments) <= 500));
