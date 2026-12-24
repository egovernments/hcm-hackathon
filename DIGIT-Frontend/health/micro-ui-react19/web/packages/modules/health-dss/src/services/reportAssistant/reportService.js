/**
 * The client of the report service (hackathon/reporting/openapi/report-service.yaml).
 * The service is used only when the global configuration gives its address in
 * REPORT_SERVICE_URL; without one the screen keeps to its sample data.
 */

/** The address of the service, without a trailing slash; empty when none is configured. */
export const reportServiceUrl = (globalConfigs) => (globalConfigs?.getConfig("REPORT_SERVICE_URL") || "").replace(/\/+$/, "");

/** An error answer of the service, or a failure to reach it (code "UNREACHABLE"). */
export class ReportError extends Error {
  constructor(code, message, correlationId, params = {}) {
    super(message || code);
    this.code = code;
    this.correlationId = correlationId;
    this.params = params;
  }
}

/** The signed-in user, read at the time of each call so that a new token is used. */
export const session = () => {
  const user = window.Digit.UserService.getUser();
  return { token: user?.access_token, user: user?.info };
};

/** Only what the service needs to know the caller: no names, phone numbers or e-mail. */
const identity = (user) =>
  user && { uuid: user.uuid, tenantId: user.tenantId, roles: (user.roles || []).map(({ code, tenantId }) => ({ code, tenantId })) };

/** The report in the user's time zone. Browsers that cannot tell theirs say "Etc/Unknown", which the service refuses. */
const zoned = (spec) => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return { ...spec, timezone: timeZone === "Etc/Unknown" ? undefined : timeZone };
};

const failure = async (response) => {
  const body = await response.json().catch(() => ({}));
  const error = body.Errors?.[0];
  return new ReportError(error?.code || "UNREACHABLE", error?.message, body.ResponseInfo?.correlationId, error?.params || {});
};

/**
 * @param baseUrl address of the service
 * @param session returns { token, user } of the signed-in user
 * @param fetcher stands in for fetch in tests
 */
export const createReportClient = (baseUrl, session, fetcher = (...args) => fetch(...args)) => {
  const request = async (url, init) => {
    const response = await fetcher(url, init).catch(() => {
      throw new ReportError("UNREACHABLE");
    });
    if (!response.ok) throw await failure(response);
    return response;
  };

  const post = async (path, body) => {
    const { token, user } = session();
    const response = await request(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "auth-token": token },
      body: JSON.stringify({ RequestInfo: { apiId: "hcm-report-ui", authToken: token, userInfo: identity(user) }, ...body }),
    });
    return response.json();
  };

  return {
    contexts: (tenantId) => post("/meta/context/_search", { criteria: { tenantId }, limit: 100 }),
    boundaries: (criteria) => post("/meta/boundaries/_search", { criteria, limit: 100 }),
    /** Templates the service has switched off cannot run, so they are never offered. */
    templates: async (tenantId, contextId) => {
      const found = await post("/templates/_search", { criteria: { tenantId, contextId }, limit: 100 });
      return { ...found, templates: (found.templates || []).filter((item) => item.enabled !== false) };
    },
    template: (tenantId, code) => post("/templates/_get", { tenantId, code }),
    /** `askedQuestions` are the keys of the questions the service need not suggest again. */
    preview: (spec, askedQuestions) => post("/reports/_preview", { spec: zoned(spec), ...(askedQuestions && { askedQuestions }) }),
    create: (spec, idempotencyKey, acknowledgeLarge) => post("/reports/_create", { spec: zoned(spec), idempotencyKey, acknowledgeLarge }),
    /** Newest first: the user's own runs and runs shared with them. `criteria` narrows them further. */
    runs: (tenantId, contextId, offset = 0, criteria = {}) =>
      post("/reports/_search", { criteria: { ...criteria, tenantId, contextId, mine: true, includeShared: true }, limit: 50, offset }),
    /** One run the user may see: their own, or one shared with them. The service checks their areas. */
    run: (tenantId, id) => post("/reports/_get", { tenantId, id }),
    cancel: (tenantId, id) => post("/reports/_cancel", { tenantId, id }),
    download: (tenantId, id) => post("/reports/_download", { tenantId, id }),
    /** `visibility` is USER for the user alone, or TEAM. */
    saveTemplate: (name, spec, idempotencyKey, visibility = "USER") =>
      post("/templates/_create", { idempotencyKey, template: { name, visibility, spec } }),
    schedules: (tenantId, contextId, offset = 0) =>
      post("/schedules/_search", { criteria: { tenantId, contextId, status: ["ACTIVE"] }, limit: 50, offset }),
    schedule: (schedule, idempotencyKey) => post("/schedules/_create", { idempotencyKey, schedule }),
    cancelSchedule: (tenantId, id) => post("/schedules/_cancel", { tenantId, id }),
    share: (tenantId, id, recipients) => post("/reports/_share", { tenantId, id, recipients, channels: ["IN_APP"] }),
    alert: (alert, idempotencyKey) => post("/alerts/_create", { idempotencyKey, alert }),
    openChat: (tenantId, contextId, locale, timezone, idempotencyKey) =>
      post("/chat/sessions/_create", { idempotencyKey, tenantId, contextId, locale, timezone }),
    /** `message` is `{ text }` or `{ reply }`, never both. */
    say: (tenantId, sessionId, message, idempotencyKey) => post("/chat/messages/_create", { idempotencyKey, tenantId, sessionId, ...message }),
    insights: (criteria) => post("/insights/_search", { criteria, limit: 10 }),
    acknowledgeInsights: (tenantId, ids) => post("/insights/_acknowledge", { tenantId, ids }),
    notifications: (tenantId) => post("/notifications/_search", { criteria: { tenantId }, limit: 20 }),
    acknowledge: (tenantId, ids) => post("/notifications/_acknowledge", { tenantId, ids }),
    /** Model use in the campaign, for roles with the AUDIT feature. */
    usage: (criteria) => post("/meta/usage/_search", { criteria, limit: 50 }),
    /** A file named by download(). Its path already holds the service's base path. */
    file: async (downloadPath) => {
      const url = new URL(downloadPath, new URL(baseUrl, window.location.origin)).href;
      return (await request(url, { headers: { "auth-token": session().token } })).blob();
    },
  };
};
