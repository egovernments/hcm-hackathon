-- A schedule's idempotency key is released (set to NULL) once it is older than the configured window,
-- so the same key can start a new schedule while the old one keeps its history.
ALTER TABLE report_schedule ALTER COLUMN idempotency_key DROP NOT NULL;
ALTER TABLE report_schedule ALTER COLUMN request_hash DROP NOT NULL;
