-- Schedules: next_run_at is UTC; the dispatcher takes due rows with FOR UPDATE SKIP LOCKED.
CREATE TABLE report_schedule (
    id                 uuid PRIMARY KEY,
    tenant_id          text NOT NULL,
    context_id         text NOT NULL,
    owner_uuid         uuid NOT NULL,
    role_code          text NOT NULL,
    scope_key          text NOT NULL,
    template_code      text,
    spec               jsonb NOT NULL,
    type               text NOT NULL CHECK (type IN ('NOW', 'ONCE', 'DAILY', 'WEEKLY', 'MONTHLY')),
    parameters         jsonb NOT NULL,
    timezone           text NOT NULL,
    end_date           date,
    effective_end_date date,
    end_reason         text CHECK (end_reason IN ('CAMPAIGN_END', 'USER')),
    recipients         jsonb NOT NULL DEFAULT '[]'::jsonb,
    channels           jsonb NOT NULL DEFAULT '[]'::jsonb,
    status             text NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED', 'CANCELLED', 'ENDED')),
    status_reason      text,
    next_run_at        timestamptz,
    last_run_at        timestamptz,
    last_run_id        uuid,
    idempotency_key    text NOT NULL,
    request_hash       text NOT NULL,
    created_at         timestamptz NOT NULL,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    version            bigint NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX report_schedule_idempotency ON report_schedule (tenant_id, owner_uuid, idempotency_key);
CREATE INDEX report_schedule_due ON report_schedule (next_run_at, id) WHERE status = 'ACTIVE';
CREATE INDEX report_schedule_owner ON report_schedule (tenant_id, context_id, owner_uuid, created_at DESC, id DESC);
CREATE INDEX report_schedule_scope ON report_schedule (tenant_id, context_id, scope_key, created_at DESC, id DESC);
