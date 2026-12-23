-- Notifications: one row per recipient and event; the row is the in-app entry and holds each channel's send status.
CREATE TABLE notification (
    id             uuid PRIMARY KEY,
    tenant_id      text NOT NULL,
    recipient_uuid uuid NOT NULL,
    event_type     text NOT NULL CHECK (event_type IN ('REPORT_READY', 'REPORT_FAILED', 'SCHEDULE_SUSPENDED', 'REPORT_SHARED', 'INSIGHT', 'ALERT_FIRED')),
    title_code     text NOT NULL,
    text           text NOT NULL CHECK (char_length(text) <= 200),
    object_type    text NOT NULL CHECK (object_type IN ('REPORT_RUN', 'SCHEDULE', 'INSIGHT', 'ALERT')),
    object_id      uuid NOT NULL,
    channels       jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at     timestamptz NOT NULL,
    read_at        timestamptz
);

CREATE UNIQUE INDEX notification_event ON notification (tenant_id, recipient_uuid, event_type, object_type, object_id);
CREATE INDEX notification_feed ON notification (tenant_id, recipient_uuid, created_at DESC, id DESC);
CREATE INDEX notification_unread ON notification (tenant_id, recipient_uuid) WHERE read_at IS NULL;
