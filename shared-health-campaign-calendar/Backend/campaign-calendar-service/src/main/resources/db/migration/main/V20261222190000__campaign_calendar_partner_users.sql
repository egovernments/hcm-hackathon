-- External partners sign in with Google (HCM / DIGIT users do not). No roles yet: a signed-in partner can do what
-- anyone can; their campaigns are marked as added by them. Only what is needed is kept: no password, no Google
-- access token.
CREATE TABLE IF NOT EXISTS calendar_user (
    id                UUID           PRIMARY KEY,
    -- Google's stable id for the account ("sub"); the email can change, this does not
    google_sub        VARCHAR(255)   NOT NULL UNIQUE,
    email             VARCHAR(320)   NOT NULL,
    name              VARCHAR(256),
    -- typed in by the partner once (their organisation)
    organisation      VARCHAR(256),
    created_time      BIGINT         NOT NULL,
    last_login_time   BIGINT         NOT NULL
);

ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES calendar_user (id);
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS last_modified_by UUID REFERENCES calendar_user (id);
