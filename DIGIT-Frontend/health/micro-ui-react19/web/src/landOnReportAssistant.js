/**
 * Sends a user who has just logged in to the Report Assistant, where the report service is set up.
 * The login screen is part of the core module and opens the home page itself, so the address is
 * changed as it does so. A link that asked for another page, and the home page opened later, are left alone.
 */
export const landOnReportAssistant = (target = window) => {
  if (!target.globalConfigs?.getConfig("REPORT_SERVICE_URL")) return;
  const home = `/${target.contextPath}/employee`;
  ["pushState", "replaceState"].forEach((method) => {
    const original = target.history[method].bind(target.history);
    target.history[method] = (state, title, url) => {
      const loggedIn = target.location.pathname === `${home}/user/login` && [home, `${home}/`].includes(String(url));
      original(state, title, loggedIn ? `${home}/dss/report-assistant` : url);
    };
  });
};
