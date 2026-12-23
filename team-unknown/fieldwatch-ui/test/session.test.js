// The engine is faked at fetch(). All records here are made up.
import { beforeEach, expect, test, vi } from "vitest";

const TOKEN = "made-up-test-value";
const LOGIN = { token: TOKEN, user_id: "s1", areas: ["d1/b1/"], expires_at: "2030-01-01T12:00:00Z" };
const reply = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), { status });
let answers, sent, S, sessionEnded;

beforeEach(async () => {
  vi.stubEnv("VITE_USE_MOCK", "false");
  vi.resetModules();
  sent = [];
  answers = { "/health": reply.bind(null, 200, { status: "UP", data: "ready" }), "/api/login": reply.bind(null, 200, LOGIN) };
  vi.stubGlobal("fetch", async (url, options) => {
    sent.push({ url, ...options });
    return answers[url.split("?")[0]]();
  });
  S = (await import("../src/services/fieldwatch/FieldWatchService.js")).FieldWatchService;
  ({ sessionEnded } = await import("../src/services/http.js"));
});
const signIn = () => S.login({ userId: "s1", password: "pw" });

test("signs in, then sends the token on api calls only", async () => {
  const me = await signIn();
  expect(me).toMatchObject({ user_id: "s1", areas: [{ area_path: "d1/b1/", name: "d1/b1/" }] });
  answers["/api/flags/summary"] = () => reply(200, { open: 1 });
  await S.summary();
  await S.health();
  expect(sent.map((r) => r.url)).toEqual(["/health", "/api/login", "/api/flags/summary", "/health"]);
  expect(JSON.parse(sent[1].body)).toEqual({ user_id: "s1", password: "pw" });
  expect(sent.map((r) => r.headers.Authorization)).toEqual([undefined, undefined, `Bearer ${TOKEN}`, undefined]);
});

test("takes the role and level of the user's highest assignment", async () => {
  answers["/api/login"] = () => reply(200, {
    ...LOGIN, areas: ["d1/", "d2/b1/"],
    assignments: [
      { area_path: "d1/", level: 2, role: "DISTRICT_SUPERVISOR" },
      { area_path: "d2/b1/", level: 1, role: "FIELD_SUPERVISOR" },
    ],
  });
  expect(await signIn()).toMatchObject({ user_id: "s1", role: "DISTRICT_SUPERVISOR", level: 2, permissions: { edit_rules: false } });
});

test("a user with no assignments has no role or level", async () => {
  expect(await signIn()).toMatchObject({ role: null, level: null, areas: [{ area_path: "d1/b1/" }] });
});

test("the calls in the HCM style carry the token and the state in the request", async () => {
  answers["/api/login"] = () => reply(200, { ...LOGIN, tenant: "made-up state" });
  answers["/fieldwatch/suggestion/v1/_update"] = () =>
    reply(400, { Errors: [{ code: "BAD_LIMIT", message: "Choose another limit.", params: ["Suggestion.limit"] }] });
  await signIn();
  await expect(S.decideLearned({ id: 7, limit: 9, action: "ACCEPT" }))
    .rejects.toMatchObject({ code: "BAD_LIMIT", message: "Choose another limit.", fields: ["Suggestion.limit"] });
  const { url, method, body } = sent.at(-1);
  expect([method, url]).toEqual(["POST", "/fieldwatch/suggestion/v1/_update?tenantId=made-up%20state"]);
  expect(JSON.parse(body)).toMatchObject({ RequestInfo: { authToken: TOKEN }, Suggestion: { id: 7, limit: 9 }, workflow: { action: "ACCEPT" } });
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

test("a wrong password shows the engine's message", async () => {
  answers["/api/login"] = () => reply(401, { code: "SIGN_IN_FAILED", message: "The user id or password is wrong.", fields: [] });
  await expect(signIn()).rejects.toThrow("The user id or password is wrong.");
  expect(sessionEnded()).toBe(false);
  expect(await S.me()).toBeNull();
});

test("an expired session drops the token", async () => {
  await signIn();
  answers["/api/flags/summary"] = () => reply(401, { code: "SIGN_IN", message: "Sign in first.", fields: [] });
  await expect(S.summary()).rejects.toMatchObject({ status: 401 });
  expect(await S.me()).toBeNull();
  expect(sessionEnded()).toBe(true);
  await signIn();
  expect(sessionEnded()).toBe(false);
});

test("signing out drops the token even when the engine is gone", async () => {
  await signIn();
  answers["/api/logout"] = () => { throw new TypeError("network"); };
  await expect(S.logout()).rejects.toThrow("Cannot reach");
  expect(await S.me()).toBeNull();
});
