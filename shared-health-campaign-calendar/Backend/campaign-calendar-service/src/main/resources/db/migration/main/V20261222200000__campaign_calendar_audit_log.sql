-- Audit log: one row for every change to a calendar record (campaigns, settings, combinable pairs, area list
-- uploads, sign-ups for emails, partner accounts), written in the same transaction as the change.
-- It holds NO personal data: never an email address, a person's name or a token. A change to a campaign's
-- owner email is noted only as {"ownerEmail": {"changed": true}} (or "set" / "removed").
CREATE TABLE IF NOT EXISTS calendar_audit_log (
    id               BIGSERIAL     PRIMARY KEY,
    -- CAMPAIGN, SETTING, COMBINABLE_PAIR, AREA_LIST, SUBSCRIPTION, PARTNER_USER
    entity_type      VARCHAR(32)   NOT NULL,
    -- the campaign's id in this service, the country key, the pair key, the hierarchy type, ...
    entity_id        VARCHAR(256)  NOT NULL,
    -- CREATED, UPDATED, STATUS_CHANGED, OWNER_EMAILS_STOPPED, ADDED, REMOVED, UPLOADED, CONFIRMED, ...
    action           VARCHAR(48)   NOT NULL,
    -- only what changed: {"field": {"from": old, "to": new}}; lists of codes as {"added": [...], "removed": [...]}
    changes          JSONB         NOT NULL DEFAULT '{}'::jsonb,
    -- HCM, PARTNER, ADMIN, SYSTEM, EMAIL_LINK
    actor_kind       VARCHAR(16)   NOT NULL,
    -- the signed-in partner (calendar_user.id), when there is one
    actor_user_id    UUID,
    source_system    VARCHAR(32),
    -- RequestInfo.msgId, when the request had one
    request_msg_id   VARCHAR(256),
    -- the country key, or 'default' (as in telemetry and saved flags)
    scope            VARCHAR(64)   NOT NULL,
    created_time     BIGINT        NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_calendar_audit_log_entity
    ON calendar_audit_log (entity_type, entity_id, created_time);
CREATE INDEX IF NOT EXISTS idx_calendar_audit_log_scope_time
    ON calendar_audit_log (scope, created_time);
