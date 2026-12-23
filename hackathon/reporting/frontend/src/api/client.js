/**
 * Every call to the backend. `scope` is the tenant and campaign the call is about; it is sent
 * as headers, and left out to use the server's default.
 */

const scopeHeaders = (scope) => ({
  ...(scope?.tenant && { "X-Tenant-Id": scope.tenant }),
  ...(scope?.campaign && { "X-Campaign-Number": scope.campaign }),
});

/** Send one request and return the response, or throw with a message a person can read. */
const send = async (path, { scope, body, failure = "Something went wrong" } = {}) => {
  const headers = scopeHeaders(scope);
  const init = body ? { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) } : { headers };
  const response = await fetch(path, init).catch(() => {
    throw new Error("Could not reach the server. Check that it is running.");
  });
  if (response.ok) return response;
  const data = await response.json().catch(() => ({}));
  throw new Error(typeof data.detail === "string" ? data.detail : `${failure} (HTTP ${response.status}).`);
};

const json = async (path, options) => (await send(path, options)).json();

export const getDatasets = () => json("/datasets");

export const getCampaigns = (tenant) => json("/campaigns", { scope: { tenant } });

export const getCampaign = (scope) => json("/campaign", { scope });

export const sendChat = (scope, { message, sessionId, spec }) =>
  json("/chat", { scope, body: { message, session_id: sessionId, current_spec: spec } });

export const previewReport = (scope, spec) => json("/reports/preview", { scope, body: spec });

export const runReport = (scope, spec) => json("/reports/run", { scope, body: spec });

/** The report as a file built by the server, so the same columns and masking apply. */
export const exportReport = async (scope, spec, format) => {
  const response = await send(`/reports/export?format=${format}`, { scope, body: spec, failure: "The download failed" });
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "");
  return { blob: await response.blob(), filename: name?.[1] ?? `report.${format}` };
};
