/**
 * Telemetry event catalog. This is the ONLY list of events the app may send.
 *
 * - Names follow Google Analytics 4 rules: snake_case, at most 40 characters.
 *   `login` is a GA4 recommended event name, so reports pick it up automatically.
 * - Each event lists the parameters it may carry. Anything else is dropped before
 *   sending (see sanitize.js), so a careless call can never leak an email, a name or
 *   a location to Google Analytics.
 * - `source` is where a campaign is run: hcm | dhis2 | commcare | reveal | other | paper.
 *
 * Adding an event: add it here, add its parameters, then register any custom
 * parameter as a custom dimension in the GA4 property so it shows in reports.
 */
export const EVENTS = Object.freeze({
  // Viewing the calendar
  COUNTRY_SELECTED: "country_selected",
  FILTER_APPLIED: "filter_applied",
  CAMPAIGN_VIEWED: "campaign_viewed",
  CALENDAR_VIEW_CHANGED: "calendar_view_changed",

  // Have it in my calendar, and emails
  CALENDAR_FILE_DOWNLOADED: "calendar_file_downloaded",
  CALENDAR_LINK_OPENED: "calendar_link_opened",
  SUBSCRIPTION_CREATED: "subscription_created",

  // Kalenda, the calendar's helper: was an answer helpful?
  KALENDA_FEEDBACK: "kalenda_feedback",

  // Partners' console (signed in)
  LOGIN: "login",
  CAMPAIGN_ADDED: "campaign_added",
  CAMPAIGN_FILE_IMPORTED: "campaign_file_imported",

  // Telemetry itself
  TELEMETRY_CONSENT: "telemetry_consent",
});

/** Parameters every event may carry. */
export const COMMON_PARAMS = ["country_code", "app_version"];

/** Allowed parameters per event. */
export const EVENT_PARAMS = Object.freeze({
  [EVENTS.COUNTRY_SELECTED]: ["country_code"],
  [EVENTS.FILTER_APPLIED]: ["filter_type", "filter_value"], // filter_value: disease or source, never free text
  [EVENTS.CAMPAIGN_VIEWED]: ["campaign_id", "source", "campaign_type"],
  [EVENTS.CALENDAR_VIEW_CHANGED]: ["view"], // day | week | month | year | timeline

  [EVENTS.CALENDAR_FILE_DOWNLOADED]: ["campaign_id", "scope"], // scope: campaign | all
  [EVENTS.CALENDAR_LINK_OPENED]: ["provider", "campaign_id"], // provider: google | outlook
  [EVENTS.SUBSCRIPTION_CREATED]: ["scope"], // area

  [EVENTS.KALENDA_FEEDBACK]: ["outcome"], // helpful | not_helpful; never the question or the answer

  [EVENTS.LOGIN]: ["method"], // google
  [EVENTS.CAMPAIGN_ADDED]: ["source", "campaign_type"], // source: how it was added (manual, dhis2, ...)
  [EVENTS.CAMPAIGN_FILE_IMPORTED]: ["outcome"], // checked | added | failed

  [EVENTS.TELEMETRY_CONSENT]: ["outcome"],
});
