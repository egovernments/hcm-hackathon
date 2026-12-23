/**
 * What the DIGIT components expect to find before they render. Import this first.
 */
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

window.Digit = window.Digit || {};
// No DIGIT deployment config here: every lookup falls back to the component's default.
window.globalConfigs = window.globalConfigs || { getConfig: () => undefined };

// The screen is English only for now; keys without a translation show as written.
i18n.use(initReactI18next).init({ lng: "en", resources: {}, initAsync: false });
