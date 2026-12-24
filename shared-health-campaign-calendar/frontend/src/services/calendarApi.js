/**
 * Client for the calendar's own backend (shared-health-campaign-calendar/Backend/campaign-calendar-service).
 * Deliberately separate from Digit's `Request`: that helper adds DIGIT RequestInfo and redirects to
 * DIGIT login pages on token errors, which is right for HCM calls but not for the calendar's API.
 * Viewing the calendar and asking for emails need no sign-in. Partners who sign in with Google get the
 * calendar's own token; calls made for them send it as "Authorization: Bearer <token>".
 */
import { getConfig } from "../config/appConfig";
import { plainMessage } from "./plainMessage";

export class CalendarApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
    // The service's own error code, e.g. GOOGLE_SIGN_IN_OFF or CAMPAIGN_ALREADY_IN_CALENDAR.
    this.code = body?.Errors?.[0]?.code || body?.code || null;
  }
}

const url = (path) => `${getConfig("CALENDAR_API_URL")}${path}`;

/** body: sent as JSON. form: a FormData, sent as multipart (the browser sets its own Content-Type). */
const request = async (path, { method = "GET", body, form, token } = {}) => {
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url(path), {
    method,
    headers,
    body: form || (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new CalendarApiError(plainMessage(data?.Errors?.[0]?.message || data?.message) || res.statusText, res.status, data);
  return data;
};

const fileForm = (file) => {
  const form = new FormData();
  form.append("file", file);
  return form;
};

export const calendarApi = {
  // Search criteria: text, country, countries, area, sourceSystem(s), organisations, projectTypes, tags, status,
  // fromDate, toDate (epoch ms), limit (1-200), offset. With a partner's token, mine: true lists their own campaigns.
  searchCampaigns: (criteria = {}, token) =>
    request("/v1/campaign/_search", { method: "POST", body: { RequestInfo: {}, SearchCriteria: criteria }, token }),
  // One campaign with its areas, boundaries and saved clashes.
  getCampaign: (id) => request(`/v1/campaign/${encodeURIComponent(id)}`),
  // Saved overlaps between campaigns, both campaigns in each: { Clashes: [...], totalCount }.
  searchOverlaps: (criteria = {}) => request("/v1/clash/_search", { method: "POST", body: { RequestInfo: {}, SearchCriteria: criteria } }),
  campaignIcsUrl: (id) => `${getConfig("CALENDAR_API_URL")}/v1/calendar/campaign/${encodeURIComponent(id)}.ics`,
  // Emails about campaigns in an area: a name path such as "Nigeria" or "Nigeria/Plateau/Jos North", or an
  // HCM boundary code. The service emails a confirmation link first; nothing is sent until it is used.
  subscribeToArea: (email, area) =>
    request("/v1/subscriptions/_subscribe", { method: "POST", body: { RequestInfo: {}, Subscription: { email, area } } }),

  /* ---------- partners (Google sign-in) ---------- */

  // The Google ID token from Google's sign-in button, once. Answers { token, tokenType, expiresAt, User }.
  signInWithGoogle: (idToken) => request("/v1/auth/google", { method: "POST", body: { idToken } }),
  // { User: { id, email, name, organisation, organisationType, uses, logoUrl } }; logoUrl: a path of this service, see logo.js.
  getMe: (token) => request("/v1/auth/me", { token }),
  setOrganisation: (token, organisation) => request("/v1/auth/me", { method: "POST", body: { organisation }, token }),
  // Any of { organisation, organisationType (OrganisationTypes code), uses: [PartnerUses codes], logo (a data URL, at
  // most 512 KB; "" removes it) }; a field left out is kept.
  updateMe: (token, profile) => request("/v1/auth/me", { method: "POST", body: profile, token }),
  // logo: a data URL (PNG, JPG or SVG, at most 512 KB), "" removes it. 400 INVALID_LOGO when it is refused.
  setLogo: (token, logo) => request("/v1/auth/me", { method: "POST", body: { logo }, token }),
  // A campaign's changes and its flags' steps, newest first: { History: [...], totalCount }.
  getCampaignHistory: (id, limit = 20) => request(`/v1/campaign/${encodeURIComponent(id)}/history?limit=${limit}`),
  // The audit log, newest first. Criteria: entityType (CAMPAIGN...), entityId, actions (["DELETED"]), fromDate,
  // toDate, limit (1-200), offset. Answers { AuditEntries: [{ entityId, action, changes, actorUserId, time }], totalCount }.
  searchAudit: (criteria) => request("/v1/audit/_search", { method: "POST", body: { RequestInfo: {}, SearchCriteria: criteria } }),
  // Changes a campaign the partner added: the whole CampaignDetails again (with its id), and why (kept in its history).
  updateCampaign: (details, reason, token) =>
    request("/v1/campaign/syncToCalendar", { method: "POST", body: { RequestInfo: {}, CampaignDetails: details, reason }, token }),
  // Takes a campaign the partner added off the calendar. campaign: { id, sourceSystem }; reason is kept in its history.
  deleteCampaign: (campaign, reason, token) =>
    request("/v1/campaign/_delete", { method: "POST", body: { RequestInfo: {}, Campaign: campaign, reason }, token }),

  /* ---------- adding campaigns ---------- */

  // { CampaignTypes: [{ code, name, aliases }] }
  getCampaignTypes: () => request("/v1/campaign-types"),
  // Countries (no parent) or the places one level under a name path: { Areas: [{ key, name, level, levelName, path }] }
  listAreas: (parent) => request(`/v1/areas${parent ? `?parent=${encodeURIComponent(parent)}` : ""}`),
  searchAreas: (country, q) => request(`/v1/areas/_search?country=${encodeURIComponent(country)}&q=${encodeURIComponent(q)}`),
  // Overlaps a campaign would have; saves nothing. CampaignDetails as for addToCalendar.
  checkCampaign: (details, token) =>
    request("/v1/clash/_check", { method: "POST", body: { RequestInfo: {}, CampaignDetails: details }, token }),
  // Writes to the owner of a campaign the check found. message: { otherCampaignId, note, shareCampaign, shareContact }; both
  // shares must be true. Answers { status: "QUEUED", organisationName }.
  messageOwner: (details, message, token) =>
    request("/v1/clash/_message", { method: "POST", body: { RequestInfo: {}, CampaignDetails: details, Message: message }, token }),
  // CampaignDetails: campaignName, projectType, startDate, endDate, areas [{ path }], sourceSystem (not HCM),
  // stage, organisationName, planUrl, activities. Answers { action, Campaign, ClashCheck }.
  addToCalendar: (details, token) =>
    request("/v1/campaign/addToCalendar", { method: "POST", body: { RequestInfo: {}, CampaignDetails: details }, token }),
  // A .csv or .xlsx: _validate only checks it, _import adds it. Both answer { rows, added, alreadyInCalendar, failed, results }.
  validateCampaignFile: (file, token) => request("/v1/campaign/_validate", { method: "POST", form: fileForm(file), token }),
  importCampaignFile: (file, token) => request("/v1/campaign/_import", { method: "POST", form: fileForm(file), token }),
  importTemplateUrl: () => url("/v1/campaign/import-template.csv"),

  /* ---------- other platforms (DHIS2) ---------- */

  // { Platforms: [{ platform: "DHIS2", supported: true }, ...] }
  listConnectors: () => request("/v1/connectors"),
  // body: { Connection: { url, username, password } or { url, token }, fromDate, toDate, programs: [{ id, campaignType,
  // campaignName, startDate, endDate }] }.
  // _find only checks and saves nothing; _publish adds the programs given. Both answer a ConnectorResult.
  findOnPlatform: (platform, body, token) =>
    request(`/v1/connectors/${encodeURIComponent(platform)}/_find`, { method: "POST", body: { RequestInfo: {}, ...body }, token }),
  publishFromPlatform: (platform, body, token) =>
    request(`/v1/connectors/${encodeURIComponent(platform)}/_publish`, { method: "POST", body: { RequestInfo: {}, ...body }, token }),
};
