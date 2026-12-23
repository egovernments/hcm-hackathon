-- Append-only audit log; a deploy should also give the app role no UPDATE, DELETE or TRUNCATE grant on this table.
CREATE TABLE audit_event (
    id             uuid PRIMARY KEY,
    at             timestamptz NOT NULL,
    tenant_id      text NOT NULL,
    context_id     text NOT NULL,
    actor_uuid     uuid NOT NULL,
    role_code      text,
    action         text NOT NULL,
    object_type    text NOT NULL,
    object_id      text NOT NULL,
    scope_key      text NOT NULL,
    outcome        text NOT NULL CHECK (outcome IN ('SUCCESS', 'REFUSED', 'FAILED')),
    reason_code    text,
    recipients     jsonb NOT NULL DEFAULT '[]'::jsonb,
    detail         jsonb NOT NULL DEFAULT '{}'::jsonb,
    correlation_id text
);

CREATE INDEX audit_event_at ON audit_event (tenant_id, context_id, scope_key, at DESC, id DESC);
CREATE INDEX audit_event_actor ON audit_event (tenant_id, context_id, scope_key, actor_uuid, at DESC);
CREATE INDEX audit_event_object ON audit_event (tenant_id, context_id, scope_key, object_id);

CREATE FUNCTION audit_event_reject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_event is append-only';
END;
$$;

CREATE TRIGGER audit_event_no_change BEFORE UPDATE OR DELETE ON audit_event
    FOR EACH ROW EXECUTE FUNCTION audit_event_reject();
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON audit_event
    FOR EACH STATEMENT EXECUTE FUNCTION audit_event_reject();
