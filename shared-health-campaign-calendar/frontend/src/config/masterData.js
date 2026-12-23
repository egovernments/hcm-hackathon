/**
 * The calendar's shared reference data, from shared-health-campaign-calendar/master-data (the "@master-data"
 * alias): one JSON file per list, MDMS-shaped ({ moduleName, <List>: [...] }), each checked by its schema in
 * master-data/schemas. Every record has a unique `code`, which the services store and send, and a `name`
 * for people; the website shows `labelKey`'s translation where a record has one.
 */
import CampaignStatuses from "@master-data/CampaignStatuses.json";
import CampaignTypes from "@master-data/CampaignTypes.json";
import Countries from "@master-data/Countries.json";
import DiseaseGroups from "@master-data/DiseaseGroups.json";
import Platforms from "@master-data/Platforms.json";

export const masterData = Object.freeze({
  CampaignStatuses: CampaignStatuses.CampaignStatuses,
  CampaignTypes: CampaignTypes.CampaignTypes,
  Countries: Countries.Countries,
  DiseaseGroups: DiseaseGroups.DiseaseGroups,
  Platforms: Platforms.Platforms,
});
