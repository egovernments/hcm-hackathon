-- Specs held by the server and named by the ref of a chat or insight button. No owner means any user of the tenant; the spec is always checked against the caller's scope.
CREATE TABLE stored_spec (
    ref        text PRIMARY KEY,
    tenant_id  text NOT NULL,
    context_id text NOT NULL,
    owner_uuid uuid,
    spec       jsonb NOT NULL,
    created_at timestamptz NOT NULL
);

-- One card per rule and area. A card keeps its id while its figures stay the same, so an acknowledgement lasts until there is news.
CREATE TABLE insight (
    id            uuid PRIMARY KEY,
    tenant_id     text NOT NULL,
    context_id    text NOT NULL,
    boundary_code text NOT NULL,
    rule          text NOT NULL,
    template_code text NOT NULL,
    priority      int NOT NULL,
    score         double precision NOT NULL,
    text          text NOT NULL CHECK (char_length(text) <= 300),
    figures       jsonb NOT NULL,
    stale         boolean NOT NULL,
    computed_at   timestamptz NOT NULL,
    UNIQUE (tenant_id, context_id, boundary_code, rule)
);

CREATE TABLE insight_ack (
    insight_id uuid NOT NULL REFERENCES insight (id) ON DELETE CASCADE,
    user_uuid  uuid NOT NULL,
    muted      boolean NOT NULL,
    at         timestamptz NOT NULL,
    PRIMARY KEY (insight_id, user_uuid)
);
