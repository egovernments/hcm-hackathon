-- Send retries follow the real clock, because a mail server does not run on campaign time.
ALTER TABLE outbox ADD COLUMN retry_at timestamptz, ADD COLUMN sent_at timestamptz;
ALTER TABLE outbox DROP CONSTRAINT outbox_state_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_state_check CHECK (state IN ('PENDING','SENT','FAILED','SKIPPED'));
CREATE INDEX outbox_waiting ON outbox (next_try_at) WHERE state = 'PENDING';
