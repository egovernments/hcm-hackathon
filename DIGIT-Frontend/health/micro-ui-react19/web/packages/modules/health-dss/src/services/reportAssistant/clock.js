/**
 * The time the screen treats as now. It is the real time, unless the global configuration gives REPORT_CLOCK_START:
 * a demonstration on a campaign that is over runs the service from that time, and the screen has to agree with it.
 */
const loadedAt = Date.now();

export const now = () => {
  const start = window.globalConfigs?.getConfig("REPORT_CLOCK_START");
  return start ? new Date(Date.parse(start) + (Date.now() - loadedAt)) : new Date();
};
