-- One shared calendar for every tenant, cluster and partner: a campaign is identified by where it came from
-- and its own id (HCM ids are random UUIDs), not by tenant. The tenant is kept only as information.
ALTER TABLE calendar_campaign ALTER COLUMN tenant_id DROP NOT NULL;
ALTER TABLE calendar_campaign DROP CONSTRAINT IF EXISTS uk_calendar_campaign_source;
ALTER TABLE calendar_campaign ADD CONSTRAINT uk_calendar_campaign_source UNIQUE (source_system, external_id);
-- saved flags and telemetry belong to a country now (the column keeps its old name)
ALTER TABLE calendar_clash ALTER COLUMN tenant_id DROP NOT NULL;
