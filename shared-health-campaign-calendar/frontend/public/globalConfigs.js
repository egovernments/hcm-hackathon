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
    // HCM Console address that a campaign's "Open in HCM" link opens (its home page, as is).
    HCM_CONSOLE_URL: "https://console-exceptionhandlers.hack.digit.org/console",
    // Address of the assistant service (../assistant), up to /assistant. Empty: no chat on the page.
    ASSISTANT_URL: "",
    // Google OAuth client id for partner sign-in (the same one the calendar service has in GOOGLE_CLIENT_IDS).
    // Add this site's address to its authorised JavaScript origins. Empty turns partner sign-in off.
    // The sandbox client id (public, not a secret); the same one the deployed calendar uses.
    GOOGLE_CLIENT_ID: "209993281405-kg29dk40kea3g8vgpmep5fvm81kbh4l4.apps.googleusercontent.com",

    // --- Telemetry ---
    // Google Analytics 4 measurement ID, e.g. "G-XXXXXXXXXX". Empty turns Google Analytics off.
    // Use this OR GTM_CONTAINER_ID, not both, or every page is counted twice.
    GA_MEASUREMENT_ID: "",
    // Google Tag Manager container ID, e.g. "GTM-XXXXXXX". Empty turns Tag Manager off.
    // This container's Google Analytics tag (G-H62L9W4QK7) counts the page views.
    GTM_CONTAINER_ID: "GTM-W8NM265Q",
    // false: analytics is always on and no consent banner is shown.
    // true: Google Analytics and Tag Manager load only after the person accepts the consent banner.
    TELEMETRY_REQUIRE_CONSENT: false,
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
