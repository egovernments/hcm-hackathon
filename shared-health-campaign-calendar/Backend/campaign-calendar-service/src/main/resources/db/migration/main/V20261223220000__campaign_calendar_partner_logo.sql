-- A partner's organisation logo (PNG, JPG or SVG, at most 512 KB), set on their profile and shown with their campaigns.
-- Stored with the partner's other organisation details (organisation, organisation_type, uses).
ALTER TABLE calendar_user ADD COLUMN IF NOT EXISTS logo              BYTEA;
ALTER TABLE calendar_user ADD COLUMN IF NOT EXISTS logo_content_type VARCHAR(32);
ALTER TABLE calendar_user ADD COLUMN IF NOT EXISTS logo_updated_time BIGINT;
