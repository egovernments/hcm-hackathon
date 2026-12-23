/** Route paths, relative to the router basename (e.g. /calendar). */
export const ROUTES = Object.freeze({
  // Public, no sign-in: home with the globe, one country's calendar, every country, one campaign.
  HOME: "/",
  COUNTRY: "/country/:countryKey",
  ALL: "/all",
  CAMPAIGN: "/campaigns/:campaignId",
  PRIVACY: "/privacy",
  // Old address of the calendar; sends people home.
  CALENDAR: "/calendar-view",

  // Signed-in partners (Google sign-in): their console.
  SIGN_IN: "/sign-in",
  MY_HOME: "/my",
  MY_CAMPAIGNS: "/my/campaigns",
  MY_ADD: "/my/add",
  MY_PROFILE: "/my/profile",
});

/** Address of one country's calendar. The key is the calendar service's country key, or "" for all. */
export const countryPath = (countryKey) => (countryKey ? `/country/${encodeURIComponent(countryKey)}` : ROUTES.ALL);

/** Address of one campaign, opened in the calendar of every country. */
export const campaignPath = (id) => `/campaigns/${encodeURIComponent(id)}`;
