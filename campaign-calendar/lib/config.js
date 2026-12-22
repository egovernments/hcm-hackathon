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
  hcm: {
    baseUrl: (e.HCM_BASE_URL || "").replace(/\/$/, ""),
    tenantId: e.HCM_TENANT_ID || "",
    username: e.HCM_ADMIN_USERNAME || "",
    password: e.HCM_ADMIN_PASSWORD || "",
    hierarchyType: e.HCM_HIERARCHY_TYPE || "ADMIN",
    districtLevel: e.HCM_DISTRICT_LEVEL || "LGA",
    syncMinutes: Number(e.HCM_SYNC_MINUTES) || 10,
  },
};
export const hcmConfigured = () => Boolean(config.hcm.baseUrl && config.hcm.tenantId && config.hcm.username && config.hcm.password);
