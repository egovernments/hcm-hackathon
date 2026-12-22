CREATE TABLE rule_version (
  rule_id text, version int,
  body    jsonb NOT NULL,                     -- the YAML rule, as JSON
  PRIMARY KEY (rule_id, version));

CREATE TABLE flag (
  id            bigserial PRIMARY KEY,
  fingerprint   text NOT NULL UNIQUE,         -- rule|campaign|worker or area|day
  rule_id       text NOT NULL, rule_version int NOT NULL,
  severity      text NOT NULL CHECK (severity IN ('high','medium','low')),
  campaign      text NOT NULL,
  worker_ref    text,                         -- pseudonym; empty when the flag is about an area
  area_path     text NOT NULL CHECK (area_path LIKE '%/'),
  day           date NOT NULL,
  measured      numeric NOT NULL, threshold numeric NOT NULL,
  evidence      jsonb NOT NULL,               -- written by the engine only
  context       jsonb NOT NULL DEFAULT '{}',  -- written by supervisors only
  status        text NOT NULL DEFAULT 'NEW' CHECK (status IN
    ('NEW','IN_REVIEW','VALIDATED','ACTION','CLOSED','DISMISSED')),
  level         int NOT NULL DEFAULT 1,       -- current escalation level
  event_at      timestamptz NOT NULL, detected_at timestamptz NOT NULL,
  ack_due_at    timestamptz, close_due_at timestamptz,
  row_version   int NOT NULL DEFAULT 1,       -- status and context changes only
  FOREIGN KEY (rule_id, rule_version) REFERENCES rule_version);
CREATE INDEX flag_area ON flag (area_path text_pattern_ops, status, severity);

CREATE TABLE flag_event (                     -- audit trail, insert only
  id bigserial PRIMARY KEY, flag_id bigint NOT NULL REFERENCES flag,
  actor text NOT NULL, action text NOT NULL,
  from_status text, to_status text, reason_code text, note text,
  changes jsonb, at timestamptz NOT NULL);
CREATE INDEX flag_event_flag ON flag_event (flag_id, id);
CREATE FUNCTION flag_event_is_insert_only() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION 'flag_event is insert only'; END $$;
CREATE TRIGGER flag_event_guard BEFORE UPDATE OR DELETE ON flag_event
  FOR EACH ROW EXECUTE FUNCTION flag_event_is_insert_only();

CREATE TABLE assignment (                     -- who supervises which area
  user_id text, area_path text CHECK (area_path LIKE '%/'),
  level int NOT NULL, email text NOT NULL,
  PRIMARY KEY (user_id, area_path));

CREATE TABLE outbox (                         -- alerts waiting to be sent
  id bigserial PRIMARY KEY, flag_id bigint NOT NULL REFERENCES flag,
  level int NOT NULL, recipient text NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','SENT','FAILED')),
  attempts int NOT NULL DEFAULT 0, next_try_at timestamptz NOT NULL,
  UNIQUE (flag_id, level, recipient));

CREATE TABLE suggestion (
  id bigserial PRIMARY KEY, rule_id text NOT NULL, param text NOT NULL,
  current_value numeric, proposed_value numeric, evidence jsonb,
  decision text, decided_by text, decided_at timestamptz);
