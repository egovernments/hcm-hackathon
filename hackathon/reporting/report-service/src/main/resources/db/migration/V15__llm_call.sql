-- One row per model call. Sizes only: prompt and chat text are never stored here.
CREATE TABLE llm_call (
    id                   uuid PRIMARY KEY,
    created_at           timestamptz NOT NULL,
    tenant_id            text NOT NULL,
    context_id           text,
    user_uuid            uuid,
    scope_key            text,
    task                 text NOT NULL,
    session_id           uuid,
    turn_idempotency_key text,
    round                integer NOT NULL,
    run_id               uuid,
    model_requested      text,
    model_used           text,
    fallback             boolean NOT NULL,
    input_tokens         bigint NOT NULL,
    output_tokens        bigint NOT NULL,
    cache_read_tokens    bigint NOT NULL,
    cache_write_tokens   bigint NOT NULL,
    cost_micro_usd       bigint NOT NULL,
    price_version        text,
    latency_ms           bigint NOT NULL,
    status               text NOT NULL CHECK (status IN ('OK', 'FAILED', 'REFUSED_QUOTA')),
    error_code           text,
    system_chars         integer NOT NULL,
    tools_chars          integer NOT NULL,
    user_chars           integer NOT NULL
);

CREATE INDEX llm_call_user ON llm_call (tenant_id, user_uuid, created_at);
CREATE INDEX llm_call_tenant ON llm_call (tenant_id, created_at);
CREATE INDEX llm_call_scope ON llm_call (tenant_id, context_id, scope_key, created_at);
CREATE INDEX llm_call_session ON llm_call (session_id);

CREATE FUNCTION llm_call_reject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'llm_call is append-only';
END;
$$;

CREATE TRIGGER llm_call_no_change BEFORE UPDATE OR DELETE ON llm_call
    FOR EACH ROW EXECUTE FUNCTION llm_call_reject();
