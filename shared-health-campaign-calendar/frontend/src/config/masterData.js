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
import Languages from "@master-data/Languages.json";
import OrganisationTypes from "@master-data/OrganisationTypes.json";
import PartnerUses from "@master-data/PartnerUses.json";
import Platforms from "@master-data/Platforms.json";
import Stages from "@master-data/Stages.json";

// One object for the whole site. config/masterDataLoader.js may replace a list with the same list from DIGIT MDMS
// before the app starts, so the lists are read through this object, not kept elsewhere.
export const masterData = {
  CampaignStatuses: CampaignStatuses.CampaignStatuses,
  CampaignTypes: CampaignTypes.CampaignTypes,
  Countries: Countries.Countries,
  DiseaseGroups: DiseaseGroups.DiseaseGroups,
  Languages: Languages.Languages,
  OrganisationTypes: OrganisationTypes.OrganisationTypes,
  PartnerUses: PartnerUses.PartnerUses,
  Platforms: Platforms.Platforms,
  Stages: Stages.Stages,
};
