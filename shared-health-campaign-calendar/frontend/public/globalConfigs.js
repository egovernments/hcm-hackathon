/*
 * Per-environment settings for the Shared Health Campaign Calendar.
 * Same shape as DIGIT's globalConfigs (window.globalConfigs.getConfig(key)) so
 * @egovernments/digit-ui-libraries can read the keys it expects.
 * Replace this file per deployment; it is not bundled.
 * Do not put secrets here: everything in this file is public.
 */
var globalConfigs = (function () {
  var config = {
    // --- Read by @egovernments/digit-ui-libraries ---
    STATE_LEVEL_TENANT_ID: "dev",
    CONTEXT_PATH: "calendar",
    LOCALE_DEFAULT: "en",
    LOCALE_REGION: "IN",
    MDMS_CONTEXT_PATH: "egov-mdms-service",
    MDMS_V2_CONTEXT_PATH: "mdms-v2",
    PROJECT_SERVICE_PATH: "health-project",
    ENABLE_SINGLEINSTANCE: false,

    // --- Calendar ---
    // Base URL of campaign-calendar-service (its context path is /campaign-calendar).
    CALENDAR_API_URL: "/campaign-calendar",
    // Where the calendar's campaigns come from: "api" (campaign-calendar-service) or "sample"
    // (made-up campaigns for demos, labelled as sample on the page).
    CALENDAR_DATA_SOURCE: "api",
    // HCM Console base URL, used for a campaign's "Open in HCM Console" link.
    HCM_CONSOLE_URL: "https://unified-qa.digit.org/workbench-ui",
    // Address of the assistant service (../assistant), up to /assistant. Empty: no chat on the page.
    ASSISTANT_URL: "",
    // Google OAuth client id for partner sign-in (the same one the calendar service has in GOOGLE_CLIENT_IDS).
    // Add this site's address to its authorised JavaScript origins. Empty turns partner sign-in off.
    // The sandbox client id (public, not a secret); the same one the deployed calendar uses.
    GOOGLE_CLIENT_ID: "209993281405-kg29dk40kea3g8vgpmep5fvm81kbh4l4.apps.googleusercontent.com",

    // --- Telemetry ---
    // Google Analytics 4 measurement ID, e.g. "G-XXXXXXXXXX". Empty turns Google Analytics off.
    GA_MEASUREMENT_ID: "",
    // When true, Google Analytics loads only after the person accepts the consent banner.
    TELEMETRY_REQUIRE_CONSENT: true,
    // Optional first-party sink for anonymous events (the calendar backend). Empty turns it off.
    TELEMETRY_BACKEND_URL: "",
    // Logs every event to the browser console, and turns on GA4 DebugView.
    TELEMETRY_DEBUG: false,
  };

  return {
    getConfig: function (key) {
      return config[key];
    },
  };
})();
