-- Report runs: one row per requested or scheduled report; file store references stay inside the files column.
CREATE TABLE report_run (
    id                 uuid PRIMARY KEY,
    tenant_id          text NOT NULL,
    context_id         text NOT NULL,
    scope_key          text NOT NULL,
    owner_uuid         uuid NOT NULL,
    role_code          text NOT NULL,
    template_code      text,
    template_version   integer,
    spec               jsonb NOT NULL,
    trigger_type       text NOT NULL CHECK (trigger_type IN ('USER', 'SCHEDULE')),
    schedule_id        uuid,
    due_at             timestamptz,
    format             text NOT NULL,
    locale             text,
    timezone           text,
    private            boolean NOT NULL DEFAULT false,
    acknowledged_large boolean NOT NULL DEFAULT false,
    estimated_rows     bigint,
    written_rows       bigint,
    file_plan          jsonb,
    status             text NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED')),
    stage              text CHECK (stage IN ('QUERYING', 'WRITING', 'PACKAGING', 'UPLOADING', 'SUMMARISING')),
    workflow_run_id    text,
    files              jsonb NOT NULL DEFAULT '[]'::jsonb,
    summary            jsonb,
    failure_code       text,
    failure_reason     text CHECK (char_length(failure_reason) <= 500),
    retryable          boolean,
    cancel_requested   boolean NOT NULL DEFAULT false,
    idempotency_key    text,
    request_hash       text,
    created_at         timestamptz NOT NULL,
    started_at         timestamptz,
    finished_at        timestamptz,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    version            bigint NOT NULL DEFAULT 0,
    CONSTRAINT report_run_schedule_pair CHECK ((trigger_type = 'SCHEDULE') = (schedule_id IS NOT NULL AND due_at IS NOT NULL)),
    CONSTRAINT report_run_user_key CHECK (trigger_type = 'SCHEDULE' OR (idempotency_key IS NOT NULL AND request_hash IS NOT NULL))
);

CREATE UNIQUE INDEX report_run_idempotency ON report_run (tenant_id, owner_uuid, idempotency_key);
CREATE UNIQUE INDEX report_run_schedule_due ON report_run (schedule_id, due_at) WHERE schedule_id IS NOT NULL;
CREATE INDEX report_run_owner_created ON report_run (tenant_id, context_id, owner_uuid, created_at DESC, id DESC);
CREATE INDEX report_run_scope_created ON report_run (tenant_id, context_id, scope_key, created_at DESC, id DESC) WHERE NOT private;
CREATE INDEX report_run_queued ON report_run (created_at) WHERE status = 'QUEUED';
