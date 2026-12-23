/**
 * Single place to read runtime settings. Values come from public/globalConfigs.js
 * (window.globalConfigs), with safe defaults so the app still starts if a key is missing.
 */
const DEFAULTS = {
  STATE_LEVEL_TENANT_ID: "dev",
  CONTEXT_PATH: "calendar",
  LOCALE_DEFAULT: "en",
  LOCALE_REGION: "IN",
  CALENDAR_API_URL: "/campaign-calendar",
  CALENDAR_DATA_SOURCE: "api",
  HCM_CONSOLE_URL: "",
  // Address of the assistant service, up to /assistant. Empty: no chat on the page.
  ASSISTANT_URL: "",
  // Google OAuth client id (type "Web application") for partner sign-in. Empty: sign-in is off.
  GOOGLE_CLIENT_ID: "",
  GA_MEASUREMENT_ID: "",
  GTM_CONTAINER_ID: "",
  TELEMETRY_REQUIRE_CONSENT: false,
  TELEMETRY_BACKEND_URL: "",
  TELEMETRY_DEBUG: false,
};

export const getConfig = (key) => {
  const value = window.globalConfigs?.getConfig?.(key);
  return value === undefined || value === null ? DEFAULTS[key] : value;
};

export const APP_VERSION = process.env.APP_VERSION || "0.0.0";

/** Router basename, e.g. "/calendar" (no trailing slash). */
export const BASENAME = (process.env.PUBLIC_PATH || "/").replace(/\/$/, "");
