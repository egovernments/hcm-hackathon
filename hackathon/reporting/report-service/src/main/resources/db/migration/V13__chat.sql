-- Chat sessions and turns. Turns are only ever added.
CREATE TABLE chat_session (
    id              uuid PRIMARY KEY,
    tenant_id       text NOT NULL,
    context_id      text NOT NULL,
    owner_uuid      uuid NOT NULL,
    scope_key       text NOT NULL,
    locale          text,
    timezone        text,
    idempotency_key text NOT NULL,
    request_hash    text NOT NULL,
    created_at      timestamptz NOT NULL,
    UNIQUE (tenant_id, owner_uuid, idempotency_key)
);

CREATE TABLE chat_turn (
    seq               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    session_id        uuid NOT NULL REFERENCES chat_session (id),
    idempotency_key   text NOT NULL,
    request_hash      text NOT NULL,
    user_message      jsonb NOT NULL,
    assistant_message jsonb NOT NULL,
    spec              jsonb,
    tool              text NOT NULL,
    model             text NOT NULL,
    input_tokens      bigint NOT NULL,
    output_tokens     bigint NOT NULL,
    latency_ms        bigint NOT NULL,
    UNIQUE (session_id, idempotency_key)
);

CREATE INDEX chat_turn_recent ON chat_turn (session_id, seq DESC);
