/**
 * Maps the calendar service's CalendarCampaign (POST /v1/campaign/_search) to the view's campaign.
 * The search gives one date span per campaign; rounds and areas come from the details call.
 */
import { toDay } from "./dates";
import { diseaseFor, sourceFor } from "./model";

export const mapCalendarCampaign = (c) => {
  if (!c || String(c.status || "").toUpperCase() === "CANCELLED") return null;
  const s = toDay(c.startDate);
  const e = toDay(c.endDate);
  if (s === null || e === null || e < s) return null;
  return {
    id: c.id,
    code: c.campaignNumber || c.externalId || "",
    name: c.campaignName || c.campaignNumber || c.id,
    countryKey: c.country || "",
    // campaignType is the service's code from its fixed list (SMC, POLIO, NTD_LF...); projectType is the source's own.
    disease: diseaseFor(c.campaignType, c.campaignTypeName, c.projectType, c.tags, c.campaignName),
    intervention: c.campaignTypeName || c.projectType || "",
    organisation: c.organisationName || "",
    source: sourceFor(c.sourceSystem),
    sourceSystem: c.sourceSystem || "HCM",
    stage: String(c.stage || "").toUpperCase() === "PLANNED" ? "planned" : "confirmed",
    rounds: [{ s, e }],
    areas: [],
    areaCount: c.boundaryCount ?? null,
    campaignNumber: c.campaignNumber || null,
    planUrl: c.planUrl || null,
  };
};

export const mapCalendarCampaigns = (list = []) => list.map(mapCalendarCampaign).filter(Boolean);

/** Areas from GET /v1/campaign/{id}: area names when the service has them, else boundary codes. */
export const areasOf = (detail) => {
  const names = (detail?.areas || []).filter(Boolean);
  if (names.length) return names;
  return (detail?.Boundaries || []).map((b) => b?.code).filter(Boolean);
};
