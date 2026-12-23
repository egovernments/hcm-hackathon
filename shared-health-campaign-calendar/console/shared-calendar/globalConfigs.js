/*
 * Sandbox settings for the shared calendar view (shared-health-campaign-calendar/frontend),
 * served by the console at /shared-calendar/. console/build-shared-calendar.sh puts this file
 * in place of the app's own public/globalConfigs.js. Same keys as that file.
 * Everything here is public: no secrets. Addresses are relative to the console's own host,
 * whose nginx sends /campaign-calendar/ to the calendar service and the rest to HCM.
 */
var globalConfigs = (function () {
  var config = {
    // --- Read by @egovernments/digit-ui-libraries ---
    STATE_LEVEL_TENANT_ID: "kb",
    CONTEXT_PATH: "shared-calendar",
    LOCALE_DEFAULT: "en",
    LOCALE_REGION: "IN",
    MDMS_CONTEXT_PATH: "egov-mdms-service",
    MDMS_V2_CONTEXT_PATH: "mdms-v2",
    PROJECT_SERVICE_PATH: "health-project",
    ENABLE_SINGLEINSTANCE: false,

    // --- Calendar ---
    CALENDAR_API_URL: "/campaign-calendar",
    CALENDAR_DATA_SOURCE: "api",
    // "Open in HCM Console" goes to our console build on the same host.
    HCM_CONSOLE_URL: "/console",

    // --- Telemetry ---
    // Google Tag Manager container; its Google Analytics tag (G-H62L9W4QK7) counts the visits.
    // GA_MEASUREMENT_ID stays empty: setting both would count every page twice.
    GA_MEASUREMENT_ID: "",
    GTM_CONTAINER_ID: "GTM-W8NM265Q",
    // false: analytics is always on and no consent banner is shown.
    TELEMETRY_REQUIRE_CONSENT: false,
    TELEMETRY_BACKEND_URL: "",
    TELEMETRY_DEBUG: false,
  };

  return {
    getConfig: function (key) {
      return config[key];
    },
  };
})();
