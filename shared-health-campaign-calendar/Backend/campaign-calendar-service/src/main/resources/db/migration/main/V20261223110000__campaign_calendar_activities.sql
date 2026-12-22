-- What happens during a campaign, as its team told it (mostly non-digital campaigns, which no other system
-- describes): [{"startDate": epoch ms, "endDate": epoch ms, "what": "Vaccination at health centres"}], earliest
-- first. Existing campaigns get an empty list.
ALTER TABLE calendar_campaign ADD COLUMN IF NOT EXISTS activities JSONB NOT NULL DEFAULT '[]'::jsonb;
