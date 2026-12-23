/**
 * Bootstrap order matters:
 *  1. window.globalConfigs is already set by public/globalConfigs.js (loaded in index.html).
 *  2. initLibraries() sets up window.Digit (services, hooks, storage) and i18next,
 *     the same way HCM Console starts.
 *  3. Bundled messages are added and the site's language is set (the one chosen before, else the browser's),
 *     telemetry starts, then React renders.
 */
import { createRoot } from "react-dom/client";
import { Hooks, initLibraries } from "@egovernments/digit-ui-libraries";
import "@egovernments/digit-ui-css/dist/index.css";
import "@egovernments/digit-ui-components-css/dist/index.css";
import "./index.css";
import App from "./App";
import { getConfig } from "./config/appConfig";
import { registerBundledMessages } from "./localization/i18n";
import { setLanguage, startLanguage } from "./localization/language";
import { initTelemetry } from "./telemetry";

window.Digit = window.Digit || {};
window.Digit.Hooks = Hooks;
window.contextPath = getConfig("CONTEXT_PATH");

const root = createRoot(document.getElementById("root"));

initLibraries()
  .then(async () => {
    registerBundledMessages();
    // A language that cannot be downloaded leaves the site in English.
    await setLanguage(startLanguage(), { remember: false }).catch(() => {});
    initTelemetry();
    root.render(<App />);
  })
  .catch((error) => {
    console.error("Calendar failed to start", error);
    root.render(<p role="alert">The calendar could not start. Please reload the page.</p>);
  });
