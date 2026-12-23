const e = process.env;
export const config = {
  port: Number(e.PORT) || 8080,
  host: e.HOST || "0.0.0.0",
  publicUrl: (e.PUBLIC_URL || `http://localhost:${Number(e.PORT) || 8080}`).replace(/\/$/, ""),
  databasePath: e.DATABASE_PATH || "data/calendar.db",
  windowDays: Number(e.OVERLAP_WINDOW_DAYS ?? 7),
  timeZone: e.CALENDAR_TIMEZONE || "Asia/Kolkata",
  trustProxy: e.TRUST_PROXY === "true",
  smtpUrl: e.SMTP_URL || "",
  mailFrom: e.MAIL_FROM || "",
  // Shown on the page "About this calendar", for example an email address or a phone number of the coordinator
  contact: e.CALENDAR_CONTACT || "",
  // Questions need Claude: a key, or the sign-in that "ant auth login" keeps on this computer
  askEnabled: Boolean(e.ANTHROPIC_API_KEY) || e.ASK_ENABLED === "true",
  askDailyLimit: Number(e.ASK_DAILY_LIMIT) || 300,
  // Reading a plan costs more than a question
  planDailyLimit: Number(e.PLAN_DAILY_LIMIT) || 100,
  hcm: {
    baseUrl: (e.HCM_BASE_URL || "").replace(/\/$/, ""),
    tenantId: e.HCM_TENANT_ID || "",
    username: e.HCM_ADMIN_USERNAME || "",
    password: e.HCM_ADMIN_PASSWORD || "",
    hierarchyType: e.HCM_HIERARCHY_TYPE || "ADMIN",
    districtLevel: e.HCM_DISTRICT_LEVEL || "LGA",
    // Campaigns whose name matches this pattern are left out, for example "test"
    exclude: e.HCM_EXCLUDE_NAMES ? new RegExp(e.HCM_EXCLUDE_NAMES, "i") : null,
    syncMinutes: Number(e.HCM_SYNC_MINUTES) || 10,
    // Where HCM's project service answers. It holds targets, staff, stores and dates changed after launch
    projectPath: (e.HCM_PROJECT_PATH || "health-project").replace(/^\/|\/$/g, ""),
  },
};
export const hcmConfigured = () => Boolean(config.hcm.baseUrl && config.hcm.tenantId && config.hcm.username && config.hcm.password);
