// Sign-in against the engine's v1 calls. The engine is faked at fetch(). All records here are made up.
import { beforeEach, expect, test, vi } from "vitest";

const TOKEN = "made-up-test-value";
const OAUTH = {
  access_token: TOKEN, token_type: "bearer", expires_in: 43200, scope: "read",
  UserRequest: { uuid: "u-1", userName: "s1", type: "EMPLOYEE", tenantId: "st", roles: [{ code: "FIELD_SUPERVISOR", name: "Field supervisor", tenantId: "st" }] },
};
const supervisor = (fields = {}) => ({
  ResponseInfo: { status: "successful" },
  Supervisor: {
    userName: "s1", tenantId: "st", roles: ["FIELD_SUPERVISOR"],
    assignments: [{ areaPath: "d1/b1/", level: 1, role: "FIELD_SUPERVISOR" }],
    ...fields,
  },
});
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
let answers, sent, S, sessionEnded;

beforeEach(async () => {
  vi.stubEnv("VITE_USE_MOCK", "false");
  vi.resetModules();
  sent = [];
  answers = {
    "/health": () => reply(200, { status: "UP", data: "ready" }),
    "/fieldwatch/user/oauth/token": () => reply(200, OAUTH),
    "/fieldwatch/supervisor/v1/_search": () => reply(200, supervisor()),
  };
  vi.stubGlobal("fetch", async (url, options) => {
    sent.push({ url, ...options });
    return answers[url.split("?")[0]]();
  });
  S = (await import("../src/services/fieldwatch/FieldWatchService.js")).FieldWatchService;
  ({ sessionEnded } = await import("../src/services/http.js"));
});
const signIn = () => S.login({ userId: "s1", password: "pw" });
const bodyOf = (r) => JSON.parse(r.body);

test("signs in with a form, then sends the token in RequestInfo only", async () => {
  const me = await signIn();
  expect(me).toMatchObject({
    userId: "s1", role: "FIELD_SUPERVISOR", level: 1, tenantId: "st",
    areas: [{ areaPath: "d1/b1/", name: "b1" }], permissions: { editRules: false, replay: false },
  });
  answers["/fieldwatch/flag/summary/v1/_search"] = () => reply(200, { Summary: { open: 1, high: 0, escalated: 0, areas: [] } });
  expect(await S.summary()).toMatchObject({ open: 1 });
  await S.health();
  expect(sent.map((r) => r.url)).toEqual([
    "/health",
    "/fieldwatch/user/oauth/token",
    "/fieldwatch/supervisor/v1/_search?tenantId=st",
    "/fieldwatch/flag/summary/v1/_search?tenantId=st",
    "/health",
  ]);
  expect(sent[1].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
  expect(Object.fromEntries(new URLSearchParams(sent[1].body))).toEqual({
    username: "s1", password: "pw", grant_type: "password", scope: "read", userType: "EMPLOYEE",
  });
  for (const r of sent.slice(2, 4)) {
    expect(r.method).toBe("POST");
    expect(bodyOf(r).RequestInfo).toMatchObject({ apiId: "fieldwatch", ver: "1.0", authToken: TOKEN });
  }
  expect(sent.every((r) => !r.headers?.Authorization)).toBe(true);
});

test("takes the role and level of the user's highest assignment", async () => {
  answers["/fieldwatch/supervisor/v1/_search"] = () => reply(200, supervisor({
    roles: ["DISTRICT_SUPERVISOR", "FIELD_SUPERVISOR"],
    assignments: [
      { areaPath: "d2/b1/", level: 1, role: "FIELD_SUPERVISOR" },
      { areaPath: "d1/", level: 2, role: "DISTRICT_SUPERVISOR" },
    ],
  }));
  expect(await signIn()).toMatchObject({
    role: "DISTRICT_SUPERVISOR", level: 2, permissions: { editRules: false },
    areas: [{ areaPath: "d2/b1/" }, { areaPath: "d1/" }],
  });
});

test("only a campaign manager may change rules", async () => {
  answers["/fieldwatch/supervisor/v1/_search"] = () => reply(200, supervisor({
    roles: ["CAMPAIGN_MANAGER"], assignments: [{ areaPath: "d1/", level: 3, role: "CAMPAIGN_MANAGER" }],
  }));
  expect(await signIn()).toMatchObject({ role: "CAMPAIGN_MANAGER", level: 3, permissions: { editRules: true } });
});

test("a user with no assignments has no role or level", async () => {
  answers["/fieldwatch/supervisor/v1/_search"] = () => reply(200, supervisor({ roles: [], assignments: [] }));
  expect(await signIn()).toMatchObject({ role: null, level: null, areas: [] });
});

test("a decision on a learned rule names the state, and an error names the field", async () => {
  answers["/fieldwatch/suggestion/v1/_update"] = () =>
    reply(400, { Errors: [{ code: "BAD_LIMIT", message: "Choose another limit.", params: ["Suggestion.limit"] }] });
  await signIn();
  await expect(S.decideLearned({ id: 7, limit: 9, action: "ACCEPT" })).rejects.toMatchObject({ code: "BAD_LIMIT", fields: ["Suggestion.limit"] });
  expect(sent.at(-1).url).toBe("/fieldwatch/suggestion/v1/_update?tenantId=st");
  expect(bodyOf(sent.at(-1))).toMatchObject({ Suggestion: { id: 7, limit: 9 }, workflow: { action: "ACCEPT" } });
});

test("keeps the token out of browser storage", async () => {
  await signIn();
  expect(JSON.stringify({ ...sessionStorage, ...localStorage }) + document.cookie).not.toContain(TOKEN);
});

test.each([[404, { error: "Not Found" }], [200, { hello: 1 }], [200, null]])("does not send the password to another service (%i %j)", async (status, body) => {
  answers["/health"] = () => reply(status, body);
  await expect(signIn()).rejects.toThrow("not the FieldWatch engine");
  expect(sent.map((r) => r.url)).toEqual(["/health"]);
});

test("a stopped engine is reported as such", async () => {
  answers["/health"] = () => new Response(null, { status: 500 });
  await expect(signIn()).rejects.toThrow("did not answer");
});

test("a wrong password says so, without the engine's details", async () => {
  answers["/fieldwatch/user/oauth/token"] = () => reply(400, { error: "invalid_request", error_description: "made-up detail" });
  await expect(signIn()).rejects.toMatchObject({ code: "invalid_request", message: "The user ID or password is wrong." });
  expect(sessionEnded()).toBe(false);
  expect(await S.me()).toBeNull();
});

test("an engine without the new sign-in call says so, not that the password is wrong", async () => {
  answers["/fieldwatch/user/oauth/token"] = () => reply(404, { timestamp: "2026-12-23T10:00:00Z", status: 404, error: "Not Found", path: "/fieldwatch/user/oauth/token" });
  await expect(signIn()).rejects.toMatchObject({ status: 404, code: null, message: expect.stringContaining("does not have the new login call") });
});

test("an expired session drops the token", async () => {
  await signIn();
  answers["/fieldwatch/flag/summary/v1/_search"] = () => reply(401, { Errors: [{ code: "InvalidAccessTokenException", message: "Sign in again.", params: null }] });
  await expect(S.summary()).rejects.toMatchObject({ status: 401, code: "InvalidAccessTokenException", fields: [] });
  const { ApiError, signInOver } = await import("../src/services/errors.js");
  expect(signInOver(await S.summary().catch((e) => e))).toBe(true); // main.jsx then shows the sign-in page
  expect(signInOver(new ApiError(401, { code: "SIGN_IN_FAILED" }))).toBe(false); // a wrong password
  expect(await S.me()).toBeNull();
  expect(sessionEnded()).toBe(true);
  await signIn();
  expect(sessionEnded()).toBe(false);
});

test("signing out sends the token to the engine and drops it", async () => {
  await signIn();
  answers["/fieldwatch/user/_logout"] = () => reply(200, { ResponseInfo: { status: "successful" } });
  await S.logout();
  expect(bodyOf(sent.at(-1))).toMatchObject({ access_token: TOKEN });
  expect(await S.me()).toBeNull();
});

test("signing out drops the token even when the engine is gone", async () => {
  await signIn();
  answers["/fieldwatch/user/_logout"] = () => { throw new TypeError("network"); };
  await expect(S.logout()).rejects.toThrow("Cannot reach");
  expect(await S.me()).toBeNull();
});

// ------------------------------------------------------------------ campaigns

const OTHER = "another-made-up-value";
const openOther = (more) => S.openCampaign({ userId: "s1", campaignNumber: "CMP-2", ...more });
const last = (path) => sent.filter((r) => r.url.startsWith(path)).at(-1);

test("opens another campaign with the login of now, and goes on with the new one", async () => {
  await signIn();
  answers["/fieldwatch/campaign/v1/_open"] = () => reply(200, { ...OAUTH, access_token: OTHER });
  answers["/fieldwatch/user/_logout"] = () => reply(401, { Errors: [{ code: "InvalidAccessTokenException", message: "late" }] });
  await openOther();
  expect(bodyOf(last("/fieldwatch/campaign/v1/_open"))).toMatchObject({ RequestInfo: { authToken: TOKEN }, Campaign: { campaignNumber: "CMP-2" } });
  expect(bodyOf(last("/fieldwatch/user/_logout")).RequestInfo.authToken).toBe(TOKEN);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await S.me(); // the old login's late 401 does not end the new one
  expect(bodyOf(last("/fieldwatch/supervisor/v1/_search")).RequestInfo.authToken).toBe(OTHER);
  expect(sessionEnded()).toBe(false);
});

test("logs in as user@campaign when the engine cannot open one, and a refusal keeps the login of now", async () => {
  await signIn();
  answers["/fieldwatch/campaign/v1/_open"] = () => reply(404, { status: 404, error: "Not Found" });
  await expect(openOther()).rejects.toMatchObject({ status: 404 });
  answers["/fieldwatch/user/oauth/token"] = () => reply(400, { error: "invalid_request", error_description: "Invalid login credentials" });
  await expect(openOther({ password: "wrong" })).rejects.toMatchObject({ code: "invalid_request" });
  expect(last("/fieldwatch/user/_logout")).toBeUndefined();
  await S.me();
  expect(bodyOf(last("/fieldwatch/supervisor/v1/_search")).RequestInfo.authToken).toBe(TOKEN);

  answers["/fieldwatch/user/oauth/token"] = () => reply(200, { ...OAUTH, access_token: OTHER });
  answers["/fieldwatch/user/_logout"] = () => reply(200, {});
  await openOther({ password: "pw" });
  expect(Object.fromEntries(new URLSearchParams(last("/fieldwatch/user/oauth/token").body))).toMatchObject({ username: "s1@CMP-2", password: "pw" });
  expect(bodyOf(last("/fieldwatch/supervisor/v1/_search")).RequestInfo.authToken).toBe(OTHER);
});
