/** Stores the person's analytics choice in this browser only. */
const STORAGE_KEY = "shcc.telemetry.consent";

export const CONSENT = Object.freeze({ UNKNOWN: "unknown", GRANTED: "granted", DENIED: "denied" });

export const readConsent = () => {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === CONSENT.GRANTED || value === CONSENT.DENIED ? value : CONSENT.UNKNOWN;
  } catch {
    return CONSENT.UNKNOWN;
  }
};

export const writeConsent = (value) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Storage blocked: the choice lasts for this page load only.
  }
};
