-- Email over SMTP (overlap rules 10 and 11): owners hear when a flag starts, once before the earlier start date,
-- and again only when a good match becomes strong; people signed up for an area hear about flags and new
-- campaigns there.

-- The owner's contact. Never returned by the API; shown only in flag emails to the other team.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS owner_email VARCHAR(320);
-- Set when the owner used "stop emails about this campaign"; cleared when the owner email changes.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS owner_email_optout BOOLEAN NOT NULL DEFAULT FALSE;

-- People signed up for a place (an area key such as nigeria/plateau/jos north, or an HCM code).
CREATE TABLE IF NOT EXISTS calendar_subscription (
    id                 UUID           PRIMARY KEY,
    email              VARCHAR(320)   NOT NULL,
    place              VARCHAR(1000)  NOT NULL,
    place_name         VARCHAR(1000)  NOT NULL,
    verified           BOOLEAN        NOT NULL DEFAULT FALSE,
    -- SHA-256 of the confirmation token; the token itself is only in the email
    verify_token_hash  VARCHAR(64),
    verify_expires     BIGINT,
    created_time       BIGINT         NOT NULL,
    verified_time      BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_calendar_subscription ON calendar_subscription (lower(email), place);
CREATE INDEX IF NOT EXISTS idx_calendar_subscription_place ON calendar_subscription (place) WHERE verified;

-- Emails waiting to go, and recently sent ones (an outbox: written with the change, sent after it).
CREATE TABLE IF NOT EXISTS calendar_email (
    id                 BIGSERIAL      PRIMARY KEY,
    kind               VARCHAR(32)    NOT NULL,
    recipient          VARCHAR(320)   NOT NULL,
    subject            VARCHAR(500)   NOT NULL,
    body               TEXT           NOT NULL,
    attachment_name    VARCHAR(200),
    attachment         TEXT,
    unsubscribe_url    VARCHAR(2000),
    -- PENDING, SENT, FAILED, or SKIPPED (email switched off when it was written)
    status             VARCHAR(16)    NOT NULL,
    attempts           INT            NOT NULL DEFAULT 0,
    last_error         VARCHAR(1000),
    next_attempt_time  BIGINT         NOT NULL,
    created_time       BIGINT         NOT NULL,
    sent_time          BIGINT,
    -- the country the email is about (for usage numbers), or "default"
    scope              VARCHAR(64)
);
CREATE INDEX IF NOT EXISTS idx_calendar_email_pending ON calendar_email (next_attempt_time) WHERE status = 'PENDING';

-- What each person was already told, so nobody gets the same news twice. subject_id is a flag or a campaign;
-- kind is STARTED, STRONG, REMINDER or NEW_CAMPAIGN. A flag's rows go when it clears, so a flag that comes back
-- is news again.
CREATE TABLE IF NOT EXISTS calendar_email_notice (
    subject_id      UUID          NOT NULL,
    recipient_hash  VARCHAR(64)   NOT NULL,
    kind            VARCHAR(16)   NOT NULL,
    created_time    BIGINT        NOT NULL,
    PRIMARY KEY (subject_id, recipient_hash, kind)
);
