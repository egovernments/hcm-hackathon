/* The API client, run against a stand-in for fetch. Tokens and ids here are made up. */
import test from "node:test";
import assert from "node:assert/strict";
import { acceptConsoleSignIn, api, callsInFlight, health } from "../src/api.js";

const answer = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => { if (body === undefined) throw new Error("not JSON"); return body; } });
let calls;
const serve = (reply) => { calls = []; globalThis.fetch = async (url, options = {}) => { calls.push({ url, ...options }); return reply(url, options); }; };
const signedIn = (token) => { globalThis.window = { Digit: { UserService: { getUser: () => ({ access_token: token }) } } }; };

test.beforeEach(() => { acceptConsoleSignIn(false); signedIn("made-up-token"); });

test("calls go to /idel on the same address, with JSON and the programme header only when given", async () => {
  serve(() => answer(200, [{ id: "PRG-A" }]));
  assert.deepEqual(await api("/programmes"), [{ id: "PRG-A" }]);
  assert.equal(calls[0].url, "/idel/programmes");
  assert.equal(calls[0].method, "GET");
  assert.deepEqual(calls[0].headers, {});
  assert.equal(calls[0].body, undefined);

  await api("/requests", { method: "POST", body: { days: 3 }, programme: "PRG-A" });
  assert.equal(calls[1].url, "/idel/requests");
  assert.deepEqual(calls[1].headers, { "Content-Type": "application/json", "X-Programme-Id": "PRG-A" });
  assert.equal(calls[1].body, '{"days":3}');
});

test("the console token is sent only when the service accepts console sign-ins", async () => {
  serve(() => answer(200, {}));
  await api("/tasks");
  assert.equal("X-Console-Token" in calls[0].headers, false);
  acceptConsoleSignIn(true);
  await api("/tasks");
  assert.equal(calls[1].headers["X-Console-Token"], "made-up-token");
  globalThis.window = {};                                         // not signed in: nothing to send
  await api("/tasks");
  assert.equal("X-Console-Token" in calls[2].headers, false);
});

test("the health check carries no token and no key", async () => {
  acceptConsoleSignIn(true);
  serve(() => answer(200, { status: "ok" }));
  assert.deepEqual(await health(), { status: "ok" });
  assert.equal(calls[0].url, "/idel/health");
  assert.equal(calls[0].headers, undefined);
  serve(() => answer(500));
  await assert.rejects(health(), /not answering/);
});

test("a refused session asks for a new sign-in; a key-only service says so", async () => {
  serve(() => answer(401, { detail: "Console session not accepted" }));
  acceptConsoleSignIn(true);
  await assert.rejects(api("/tasks"), (e) => e.signIn === true && /Sign in to the console again/.test(e.message));
  acceptConsoleSignIn(false);
  await assert.rejects(api("/tasks"), (e) => e.signIn === false && /needs an access key/.test(e.message));
});

test("the service's own words are shown for a refusal, and a plain message otherwise", async () => {
  serve(() => answer(409, { detail: "This task already has a result." }));
  await assert.rejects(api("/tasks/T-1/outcome", { method: "POST", body: {} }), /This task already has a result\./);
  serve(() => answer(422, { detail: [{ msg: "field required" }] }));
  await assert.rejects(api("/requests", { method: "POST", body: {} }), /The request was not accepted\./);
  serve(() => answer(502));
  await assert.rejects(api("/tasks"), /Cannot reach the service\. Try again in a moment\./);
  serve(() => answer(503, { detail: "The console sign-in could not be confirmed with HCM. Try again in a moment." }));
  await assert.rejects(api("/tasks"), /could not be confirmed with HCM/);
});

test("no connection and no answer in time are told apart, and the count of calls in flight returns to zero", async () => {
  serve(() => { throw new TypeError("failed to fetch"); });
  await assert.rejects(api("/tasks"), /Cannot reach the service\. Check the connection/);
  serve((url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  }));
  const slow = api("/tasks", { wait: 20 });
  assert.equal(callsInFlight(), 1);
  await assert.rejects(slow, /took too long/);
  assert.equal(callsInFlight(), 0);
});

test("the token never appears in an error message", async () => {
  acceptConsoleSignIn(true);
  for (const reply of [() => answer(401, {}), () => answer(503, {}), () => { throw new TypeError("x"); }]) {
    serve(reply);
    await assert.rejects(api("/tasks"), (e) => !e.message.includes("made-up-token"));
  }
});
