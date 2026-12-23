-- When a flag was saved and last changed, in real time. event_at, detected_at and the trail follow the campaign clock.
ALTER TABLE flag ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN changed_at timestamptz NOT NULL DEFAULT now();
CREATE FUNCTION flag_set_changed_at() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN NEW.changed_at := clock_timestamp(); RETURN NEW; END $$;
-- The engine saves the same numbers again on every run, and that is no change.
CREATE TRIGGER flag_changed_at BEFORE UPDATE ON flag
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION flag_set_changed_at();
CREATE INDEX flag_changed ON flag (changed_at);
