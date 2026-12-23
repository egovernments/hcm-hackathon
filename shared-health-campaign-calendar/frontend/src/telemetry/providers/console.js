/** Logs events to the browser console. Used in development and when TELEMETRY_DEBUG is on. */
export const createConsoleProvider = () => ({
  name: "console",
  requiresConsent: false,
  setConsent(granted) {
    console.info("[telemetry] consent", granted ? "granted" : "denied");
  },
  page(page) {
    console.info("[telemetry] page_view", page);
  },
  event(name, params) {
    console.info("[telemetry]", name, params);
  },
});
