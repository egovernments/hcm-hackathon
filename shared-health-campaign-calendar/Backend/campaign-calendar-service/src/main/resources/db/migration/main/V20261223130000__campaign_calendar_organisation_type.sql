-- The kind of organisation a signed-in partner works for (profile, sign-up question "Type of organisation"):
-- NGO, GOVERNMENT, UN_AGENCY, DONOR, RESEARCH or OTHER. A code, so the screens can show it in any language.
ALTER TABLE calendar_user ADD COLUMN IF NOT EXISTS organisation_type VARCHAR(32);
