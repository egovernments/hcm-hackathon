/** Route paths, relative to the router basename (e.g. /calendar). */
export const ROUTES = Object.freeze({
  // Public, no sign-in: home with the globe, one country's calendar, every country, one campaign.
  HOME: "/",
  COUNTRY: "/country/:countryKey",
  ALL: "/all",
  CAMPAIGN: "/campaigns/:campaignId",
  PRIVACY: "/privacy",
  // Start adding a campaign: the first questions, before signing in.
  ADD: "/add",
  // Old address of the calendar; sends people home.
  CALENDAR: "/calendar-view",

  // Signed-in partners (Google sign-in): their console.
  SIGN_IN: "/sign-in",
  MY_HOME: "/my",
  MY_CAMPAIGNS: "/my/campaigns",
  MY_ADD: "/my/add",
  MY_PROFILE: "/my/profile",
  // Every change to the partner's campaigns; /my/changes/:campaignId for one campaign.
  MY_CHANGES: "/my/changes",
  MY_CHANGES_ONE: "/my/changes/:campaignId",
  // First sign-in: language, name, organisation, logo and what they use the calendar for.
  MY_SETUP: "/welcome",
});

/** Address of one campaign's change log. */
export const changesPath = (campaignId) => `/my/changes/${encodeURIComponent(campaignId)}`;

/** Address of one or more countries' calendar ("nigeria" or "nigeria,kenya": the calendar service's country keys), or "" for all. */
export const countryPath = (countryKey) =>
  countryKey ? `/country/${String(countryKey).split(",").map(encodeURIComponent).join(",")}` : ROUTES.ALL;

/** Address of one campaign, opened in the calendar of every country. */
export const campaignPath = (id) => `/campaigns/${encodeURIComponent(id)}`;
