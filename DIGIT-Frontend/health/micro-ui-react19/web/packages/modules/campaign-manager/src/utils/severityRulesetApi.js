// Loads and saves a campaign's ruleset in MDMS, for the severity rulesets screen. Uses the console's global Digit.CustomService.
// The imports end in .js so that Node's test runner can read this file.
import { I18N_KEYS } from "./i18nKeyConstants.js";
import { copyForCampaign, DEFAULT, SCHEMA_CODE } from "./severityRulesets.js";

const K = I18N_KEYS.SEVERITY_RULESETS;

const post = (url, body) => Digit.CustomService.getResponse({ url, body, useCache: false });
const mdms = (path, body) => post(`/${window?.globalConfigs?.getConfig("MDMS_V2_CONTEXT_PATH") || "mdms-v2"}/v2/${path}`, body);

// All rulesets of a campaign type: the default one, and those of its campaigns.
const searchRulesets = async (tenantId, campaignType) => {
  const response = await mdms("_search", { MdmsCriteria: { tenantId, schemaCode: SCHEMA_CODE, filters: { campaignType }, isActive: true, limit: 500 } });
  return (response?.mdms || []).filter((m) => m.isActive && m.data?.campaignType === campaignType);
};
const pick = (records, number) => {
  const found = records.filter((m) => m.data.campaignNumber === number);
  if (found.length > 1) throw new Error(`${found.length} active rulesets for ${number}`);
  return found[0];
};

// The campaign's own ruleset (an MDMS record), or a copy of its type's default one that is not saved yet (no id).
export const loadRuleset = async (tenantId, campaignNumber) => {
  const response = await post("/project-factory/v1/project-type/search", { CampaignDetails: { tenantId, campaignNumber, isOverrideDatesFromProject: true } });
  const campaign = response?.CampaignDetails?.[0];
  if (!campaign?.projectType) return { problem: K.NO_CAMPAIGN };
  const records = await searchRulesets(tenantId, campaign.projectType);
  const own = pick(records, campaignNumber);
  if (own) return { record: own };
  const base = pick(records, DEFAULT);
  if (!base) return { problem: K.NO_RULESET, campaignType: campaign.projectType };
  if (!campaign.startDate || !campaign.endDate) return { problem: K.NO_DATES };
  return { record: { tenantId, schemaCode: SCHEMA_CODE, isActive: true, data: copyForCampaign(base.data, campaign, records.map((m) => m.data)) } };
};

// Returns the saved record, or null if someone else (another manager, or the engine that learns from feedback) saved first.
export const saveRuleset = async (record, data) => {
  const now = pick(await searchRulesets(record.tenantId, data.campaignType), data.campaignNumber);
  if (now && (!record.id || now.data.version > record.data.version)) return null;
  const response = await mdms(`${record.id ? "_update" : "_create"}/${SCHEMA_CODE}`, {
    Mdms: { ...record, data: record.id ? { ...data, version: data.version + 1 } : data },
  });
  const saved = response?.mdms?.[0];
  if (!saved) throw new Error("MDMS did not return the saved ruleset");
  return saved;
};
