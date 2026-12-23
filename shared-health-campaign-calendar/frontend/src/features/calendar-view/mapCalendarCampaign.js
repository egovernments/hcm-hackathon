/**
 * Maps the calendar service's CalendarCampaign (POST /v1/campaign/_search) to the view's campaign.
 * The search gives one date span per campaign; rounds and areas come from the details call.
 */
import { pictureUrl } from "../../services/pictureUrl";
import { toDay } from "./dates";
import { diseaseFor, diseaseForCode, diseaseForType, isShownStatus, sourceFor } from "./model";

export const mapCalendarCampaign = (c) => {
  // Not on the public calendar: cancelled campaigns and drafts (master-data CampaignStatuses).
  if (!c || !isShownStatus(c.status)) return null;
  const s = toDay(c.startDate);
  const e = toDay(c.endDate);
  if (s === null || e === null || e < s) return null;
  return {
    id: c.id,
    code: c.campaignNumber || c.externalId || "",
    name: c.campaignName || c.campaignNumber || c.id,
    countryKey: c.country || "",
    // The service's disease group code first, then its campaign type code (master-data CampaignTypes), then words.
    disease:
      diseaseForCode(c.disease) || diseaseForType(c.campaignType) || diseaseFor(c.campaignTypeName, c.projectType, c.tags, c.campaignName),
    intervention: c.campaignTypeName || c.projectType || "",
    organisation: c.organisationName || "",
    // The organisation's own logo, when it set one in its profile.
    organisationLogo: pictureUrl(c.organisationLogoUrl),
    source: sourceFor(c.sourceSystem),
    sourceSystem: c.sourceSystem || "HCM",
    stage: String(c.stage || "").toUpperCase() === "PLANNED" ? "planned" : "confirmed",
    rounds: [{ s, e }],
    areas: [],
    areaCount: c.boundaryCount ?? null,
    campaignNumber: c.campaignNumber || null,
    planUrl: c.planUrl || null,
    changedAt: c.lastModifiedTime || c.createdTime || 0,
    // What happens during the campaign, as its team told the calendar (whole days, earliest first).
    reported: activitiesOf(c.activities),
  };
};

const activitiesOf = (list) =>
  (Array.isArray(list) ? list : [])
    .map((a) => ({ s: toDay(a?.startDate), e: toDay(a?.endDate), what: String(a?.what || "").trim() }))
    .filter((a) => a.s !== null && a.e !== null && a.e >= a.s && a.what)
    .sort((a, b) => a.s - b.s);

export const mapCalendarCampaigns = (list = []) => list.map(mapCalendarCampaign).filter(Boolean);

/** Areas from GET /v1/campaign/{id}: area names when the service has them, else boundary codes. */
export const areasOf = (detail) => {
  const names = (detail?.areas || []).filter(Boolean);
  if (names.length) return names;
  return (detail?.Boundaries || []).map((b) => b?.code).filter(Boolean);
};
