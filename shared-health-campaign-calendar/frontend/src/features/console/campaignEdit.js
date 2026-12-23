/**
 * Changing or deleting a campaign the partner added (design prototype My Campaigns: ReasonDialog, EditDialog),
 * apart from the screens: the reasons, the edit form's draft, and the CampaignDetails sent back to the service.
 * The service finds the stored campaign by its sourceSystem and its own id (externalId), and replaces it whole
 * (POST /v1/campaign/syncToCalendar), so every stored detail goes back with the changes.
 */
import { isoOf, toDay } from "../calendar-view/dates";
import { dayMs } from "./addCampaign";

/** The service keeps at most this many characters of a reason. */
export const MAX_REASON = 200;

export const REASONS = Object.freeze(["SHCC_MY_REASON_TOGETHER", "SHCC_MY_REASON_CHANGED", "SHCC_MY_REASON_NONE"]);
export const TOGETHER = REASONS[0];
export const NO_ANSWER = REASONS[2];

/** The reason as it is kept in the campaign's history, in the partner's language; "" when they chose not to answer. */
export const reasonText = (pick, found, t) => {
  if (!pick || pick === NO_ANSWER) return "";
  const text = pick === TOGETHER ? t("SHCC_MY_REASON_FOUND", { reason: t(pick), answer: t(found === "yes" ? "SHCC_MY_YES" : "SHCC_MY_NO") }) : t(pick);
  return text.slice(0, MAX_REASON);
};

/** "jos north" to "Jos North": the service keeps place names as lower-case keys. */
export const titleCase = (s) => String(s || "").replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** The deepest of the campaign's area keys ("nigeria/plateau/jos north"): a key with nothing listed under it. */
export const deepestAreas = (keys = []) => keys.filter((k) => !keys.some((x) => x !== k && x.startsWith(`${k}/`)));

/** The first-level places under the country, for the form ("Kano, Kaduna"). */
export const placesText = (keys = []) =>
  [...new Set(keys.map((k) => k.split("/")[1]).filter(Boolean))].map(titleCase).join(", ");

/** The form's starting values from GET /v1/campaign/{id}. */
export const draftOf = (detail) => {
  const c = detail?.Campaign || {};
  return {
    name: c.campaignName || "",
    country: c.country || "",
    type: c.campaignType || "",
    start: c.startDate ? isoOf(toDay(c.startDate)) : "",
    end: c.endDate ? isoOf(toDay(c.endDate)) : "",
    places: placesText(detail?.areas || []),
  };
};

/** The form's checks: a message key, or "" when it can be saved. */
export const checkDraft = (d) => {
  if (!d.name.trim() || !d.country || !d.type || !d.start || !d.end) return "SHCC_MY_ERR_FIELDS";
  if (d.end < d.start) return "SHCC_MY_ERR_END";
  return "";
};

/** True when the form says the same as the stored campaign. */
export const sameDraft = (a, b) => ["name", "country", "type", "start", "end", "places"].every((k) => String(a[k]).trim() === String(b[k]).trim());

/**
 * The campaign's events on its new days: they move with the start date, and one that would fall outside the campaign
 * is cut at its first or last day (the service takes events only within the campaign's dates).
 */
const movedEvents = (events, by, first, last) => {
  const day = (ms) => Math.min(Math.max(toDay(ms) + by, first), last);
  return events.map(({ what, startDate, endDate }) => ({
    what,
    startDate: dayMs(isoOf(day(startDate))),
    endDate: dayMs(isoOf(day(endDate))),
  }));
};

/**
 * The CampaignDetails for syncToCalendar: the stored campaign with the form's values.
 * `countryName` names a country key as the service's area list does ("Nigeria"). Areas are only rebuilt when the
 * country or the places changed; otherwise the stored ones (at every depth) go back as they were. A place that was
 * there before keeps the boundaries stored under it: only a new one is taken whole.
 */
export const toEditDetails = (detail, start, draft, countryName = titleCase) => {
  const c = detail.Campaign;
  const placesChanged = draft.country !== start.country || draft.places.trim() !== start.places.trim();
  const country = countryName(draft.country);
  const named = draft.places
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const stored = deepestAreas(detail.areas || []).map((k) => k.split("/").map(titleCase));
  const under = (p) => {
    const kept = draft.country === start.country ? stored.filter((a) => a[1]?.toLowerCase() === p.toLowerCase()) : [];
    return kept.length ? kept : [[country, p]];
  };
  const areas = placesChanged || !stored.length ? (named.length ? named.flatMap(under) : [[country]]) : stored;
  // The owner's choice of stage: a started or finished campaign's dates are fixed, so it counts as confirmed.
  const stage = String(c.stage || "").toUpperCase() === "PLANNED" ? "PLANNED" : "CONFIRMED";
  const out = {
    id: c.externalId,
    sourceSystem: c.sourceSystem,
    campaignName: draft.name.trim(),
    // Unchanged type: the stored text goes back, so the history shows no change that was not made.
    projectType: draft.type === start.type ? c.projectType || draft.type : draft.type,
    startDate: dayMs(draft.start),
    endDate: dayMs(draft.end),
    status: c.status,
    stage,
    areas: areas.map((path) => ({ path })),
  };
  if (c.organisationName) out.organisationName = c.organisationName;
  if (c.planUrl) out.planUrl = c.planUrl;
  if (c.tags?.length) out.tags = c.tags;
  if (c.seriesId) out.seriesId = c.seriesId;
  if (c.tenantId) out.tenantId = c.tenantId;
  if (c.activities?.length) {
    const datesChanged = draft.start !== start.start || draft.end !== start.end;
    out.activities = datesChanged
      ? movedEvents(c.activities, toDay(draft.start) - toDay(start.start), toDay(draft.start), toDay(draft.end))
      : c.activities.map(({ what, startDate, endDate }) => ({ what, startDate, endDate }));
  }
  return out;
};
