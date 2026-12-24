import { expect, test, vi } from "vitest";
import { createReportClient, reportServiceUrl } from "./reportService";

const config = (value) => ({ getConfig: () => value });
const session = () => ({
  token: "token-1",
  user: { uuid: "u-1", tenantId: "demo", name: "Not sent", roles: [{ code: "R", tenantId: "demo", name: "Not sent" }] },
});
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

test("there is no service address unless one is configured", () => {
  expect(reportServiceUrl(undefined)).toBe("");
  expect(reportServiceUrl(config("/report-service/v1/"))).toBe("/report-service/v1");
});

test("a call carries the token and only what identifies the caller", async () => {
  const calls = [];
  const client = createReportClient("/svc", session, async (url, init) => {
    calls.push([url, init]);
    return answer(200, { contexts: [] });
  });
  await client.contexts("demo");
  const [url, init] = calls[0];
  expect(url).toBe("/svc/meta/context/_search");
  expect(init.headers["auth-token"]).toBe("token-1");
  expect(JSON.parse(init.body).RequestInfo.userInfo).toEqual({ uuid: "u-1", tenantId: "demo", roles: [{ code: "R", tenantId: "demo" }] });
});

test("an error answer keeps the service's code, support reference and values", async () => {
  const body = { Errors: [{ code: "OUT_OF_SCOPE", message: "Outside", params: { field: "area" } }], ResponseInfo: { correlationId: "c-1" } };
  const client = createReportClient("/svc", session, async () => answer(403, body));
  await expect(client.runs("demo", "c")).rejects.toMatchObject({ code: "OUT_OF_SCOPE", correlationId: "c-1", params: { field: "area" } });
});

test("the reports list asks for the user's own runs and those shared with them", async () => {
  const calls = [];
  const client = createReportClient("/svc", session, async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return answer(200, { runs: [], totalCount: 0 });
  });
  await client.runs("demo", "c", 50, { status: ["COMPLETED"] });
  expect(calls[0][0]).toBe("/svc/reports/_search");
  expect(calls[0][1]).toMatchObject({
    criteria: { tenantId: "demo", contextId: "c", status: ["COMPLETED"], mine: true, includeShared: true },
    offset: 50,
  });
});

test("a service that cannot be reached is reported as such", async () => {
  const client = createReportClient("/svc", session, async () => Promise.reject(new TypeError("offline")));
  await expect(client.templates("demo", "c")).rejects.toMatchObject({ code: "UNREACHABLE" });
});

test("a template the service has switched off is not listed", async () => {
  const templates = [{ code: "ON", enabled: true }, { code: "OFF", enabled: false }, { code: "SAVED" }];
  const client = createReportClient("/svc", session, async () => answer(200, { templates }));
  expect((await client.templates("demo", "c")).templates.map((item) => item.code)).toEqual(["ON", "SAVED"]);
});

test("a preview, a new report and one run again carry the user's time zone", async () => {
  const sent = [];
  const client = createReportClient("/svc", session, async (url, init) => {
    sent.push(JSON.parse(init.body).spec);
    return answer(200, {});
  });
  const zone = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Africa/Maputo" });
  await client.preview({ templateCode: "A" });
  await client.create({ templateCode: "A", timezone: "UTC" }, "key-1", false);
  zone.mockReturnValue({ timeZone: "Etc/Unknown" });
  await client.create({ templateCode: "A", timezone: "UTC" }, "key-2", false);
  zone.mockRestore();
  expect(sent).toEqual([{ templateCode: "A", timezone: "Africa/Maputo" }, { templateCode: "A", timezone: "Africa/Maputo" }, { templateCode: "A" }]);
});

test("without a campaign the user's own runs of every campaign are asked for", async () => {
  let body;
  const client = createReportClient("/svc", session, async (url, init) => {
    body = JSON.parse(init.body);
    return answer(200, { runs: [] });
  });
  await client.runs("demo");
  expect(body.criteria).toEqual({ tenantId: "demo", mine: true, includeShared: true });
  expect(body.limit).toBe(50);
});

test("an AI limit answer keeps which limit was reached", async () => {
  const body = { Errors: [{ code: "AI_QUOTA_EXCEEDED", params: { limit: "SESSION_TURNS" } }] };
  const client = createReportClient("/svc", session, async () => answer(429, body));
  await expect(client.say("demo", "s-1", { text: "hi" }, "k-1")).rejects.toMatchObject({ code: "AI_QUOTA_EXCEEDED", params: { limit: "SESSION_TURNS" } });
});

test("usage is asked for with the chosen grouping", async () => {
  const calls = [];
  const client = createReportClient("/svc", session, async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return answer(200, { items: [], totalCount: 0 });
  });
  await client.usage({ tenantId: "demo", contextId: "c", groupBy: "MODEL" });
  expect(calls[0][0]).toBe("/svc/meta/usage/_search");
  expect(calls[0][1].criteria).toEqual({ tenantId: "demo", contextId: "c", groupBy: "MODEL" });
});
