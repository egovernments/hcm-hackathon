/**
 * Telemetry facade. Features call `track(EVENTS.X, params)` and never talk to Google
 * Analytics directly, so the provider can change (GA4, the calendar backend, both, or
 * neither) without touching feature code.
 *
 *   import { track, EVENTS } from "@src/telemetry";
 *   track(EVENTS.CAMPAIGN_VIEWED, { campaign_id: "c1", source: "hcm", campaign_type: "malaria" });
 */
import { APP_VERSION, getConfig } from "../config/appConfig";
import { EVENTS } from "./events";
import { sanitizeEvent, sanitizePath } from "./sanitize";
import { createGa4Provider } from "./providers/ga4";
import { createGtmProvider } from "./providers/gtm";
import { createConsoleProvider } from "./providers/console";
import { createBackendProvider } from "./providers/backend";
import { readConsent, writeConsent, CONSENT } from "./consent";

const providers = [];
const commonParams = { app_version: APP_VERSION };
let consent = CONSENT.UNKNOWN;

const isTrue = (value) => value === true || value === "true";

export const initTelemetry = () => {
  if (providers.length) return; // already initialised

  const debug = isTrue(getConfig("TELEMETRY_DEBUG"));
  if (debug || process.env.NODE_ENV !== "production") providers.push(createConsoleProvider());

  const backendUrl = getConfig("TELEMETRY_BACKEND_URL");
  if (backendUrl) providers.push(createBackendProvider({ url: backendUrl }));

  const measurementId = getConfig("GA_MEASUREMENT_ID");
  if (measurementId) providers.push(createGa4Provider({ measurementId, debug }));

  const containerId = getConfig("GTM_CONTAINER_ID");
  if (containerId) providers.push(createGtmProvider({ containerId }));

  // Without the consent requirement, consent-gated providers start straight away.
  consent = isTrue(getConfig("TELEMETRY_REQUIRE_CONSENT")) ? readConsent() : CONSENT.GRANTED;
  applyConsent();
};

const applyConsent = () => {
  const granted = consent === CONSENT.GRANTED;
  providers.forEach((p) => p.setConsent(granted));
};

const canSend = (provider) => !provider.requiresConsent || consent === CONSENT.GRANTED;

/** True when the consent banner should be shown. */
export const needsConsentDecision = () =>
  consent === CONSENT.UNKNOWN && providers.some((p) => p.requiresConsent);

export const setConsent = (granted) => {
  consent = granted ? CONSENT.GRANTED : CONSENT.DENIED;
  writeConsent(consent);
  applyConsent();
  track(EVENTS.TELEMETRY_CONSENT, { outcome: granted ? "granted" : "denied" });
  // The page the person is on was not counted by consent-gated providers; count it now.
  if (granted) trackPageView(window.location.pathname);
};

export const track = (name, params = {}) => {
  const clean = sanitizeEvent(name, { ...commonParams, ...params });
  if (!clean) {
    if (process.env.NODE_ENV !== "production") console.warn(`[telemetry] "${name}" is not in telemetry/events.js; not sent`);
    return;
  }
  providers.filter(canSend).forEach((p) => p.event(name, clean));
};

export const trackPageView = (path, title = document.title) => {
  const page = { path: sanitizePath(path), title };
  providers.filter(canSend).forEach((p) => p.page(page));
};

export { EVENTS };
export { usePageTracking } from "./usePageTracking";
