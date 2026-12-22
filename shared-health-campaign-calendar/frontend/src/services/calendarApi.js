/**
 * Client for the calendar's own backend (shared-health-campaign-calendar/Backend/campaign-calendar-service).
 * Deliberately separate from Digit's `Request`: that helper adds DIGIT RequestInfo and redirects to
 * DIGIT login pages on token errors, which is right for HCM calls but not for the calendar's public API.
 * Every call here is public: viewing the calendar and asking for emails need no sign-in.
 */
import { getConfig } from "../config/appConfig";

export class CalendarApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const request = async (path, { method = "GET", body } = {}) => {
  const res = await fetch(`${getConfig("CALENDAR_API_URL")}${path}`, {
    method,
    headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new CalendarApiError(data?.Errors?.[0]?.message || data?.message || res.statusText, res.status, data);
  return data;
};

export const calendarApi = {
  // Search criteria: country, area, sourceSystem, projectTypes, tags, status, fromDate, toDate (epoch ms), limit, offset.
  searchCampaigns: (criteria = {}) =>
    request("/v1/campaign/_search", { method: "POST", body: { RequestInfo: {}, SearchCriteria: criteria } }),
  // One campaign with its areas, boundaries and saved clashes.
  getCampaign: (id) => request(`/v1/campaign/${encodeURIComponent(id)}`),
  campaignIcsUrl: (id) => `${getConfig("CALENDAR_API_URL")}/v1/calendar/campaign/${encodeURIComponent(id)}.ics`,
  // Emails about campaigns in an area: a name path such as "Nigeria" or "Nigeria/Plateau/Jos North", or an
  // HCM boundary code. The service emails a confirmation link first; nothing is sent until it is used.
  subscribeToArea: (email, area) =>
    request("/v1/subscriptions/_subscribe", { method: "POST", body: { RequestInfo: {}, Subscription: { email, area } } }),
};
