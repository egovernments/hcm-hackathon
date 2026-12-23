-- Templates saved by users (USER or TEAM); system templates stay in the templates file. Code is unique per tenant: templates/_get names tenant and code only.
CREATE TABLE report_template (
    id                 uuid PRIMARY KEY,
    code               text NOT NULL,
    version            integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    tenant_id          text NOT NULL,
    context_id         text NOT NULL,
    owner_uuid         uuid NOT NULL,
    visibility         text NOT NULL CHECK (visibility IN ('USER', 'TEAM')),
    role_codes         jsonb NOT NULL DEFAULT '[]'::jsonb,
    scope_key          text NOT NULL,
    base_template_code text,
    dataset            text NOT NULL,
    name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    spec               jsonb NOT NULL,
    idempotency_key    text NOT NULL,
    request_hash       text NOT NULL,
    created_at         timestamptz NOT NULL
);

CREATE UNIQUE INDEX report_template_code ON report_template (tenant_id, code);
CREATE UNIQUE INDEX report_template_idempotency ON report_template (tenant_id, owner_uuid, idempotency_key);
CREATE INDEX report_template_owner ON report_template (tenant_id, context_id, owner_uuid, created_at DESC);
CREATE INDEX report_template_team ON report_template (tenant_id, context_id, scope_key, created_at DESC) WHERE visibility = 'TEAM';
