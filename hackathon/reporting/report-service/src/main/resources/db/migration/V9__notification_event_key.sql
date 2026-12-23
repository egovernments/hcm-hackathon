-- The same event can happen again on one object: another person shares a report, an alert crosses its threshold again.
ALTER TABLE notification ADD COLUMN event_key text NOT NULL DEFAULT '';
DROP INDEX notification_event;
CREATE UNIQUE INDEX notification_event ON notification (tenant_id, recipient_uuid, event_type, object_type, object_id, event_key);
