-- Threshold alerts. crossed holds a short hash of each row now over the threshold, so an alert fires again only for a new row.
CREATE TABLE alert (
    id              uuid PRIMARY KEY,
    tenant_id       text NOT NULL,
    context_id      text NOT NULL,
    owner_uuid      uuid NOT NULL,
    role_code       text NOT NULL,
    scope_key       text NOT NULL,
    spec            jsonb NOT NULL,
    measure         text NOT NULL,
    op              text NOT NULL CHECK (op IN ('LT', 'LTE', 'GT', 'GTE')),
    value           numeric NOT NULL,
    recipients      jsonb NOT NULL,
    channels        jsonb NOT NULL,
    status          text NOT NULL CHECK (status IN ('ACTIVE', 'CANCELLED', 'ENDED')),
    end_date        date,
    crossed         jsonb NOT NULL DEFAULT '[]'::jsonb,
    version         bigint NOT NULL DEFAULT 0,
    last_checked_at timestamptz,
    last_fired_at   timestamptz,
    idempotency_key text NOT NULL,
    request_hash    text NOT NULL,
    created_at      timestamptz NOT NULL,
    UNIQUE (tenant_id, owner_uuid, idempotency_key)
);

CREATE INDEX alert_active ON alert (tenant_id, context_id) WHERE status = 'ACTIVE';
CREATE INDEX alert_scope ON alert (tenant_id, context_id, scope_key, created_at DESC, id DESC);
