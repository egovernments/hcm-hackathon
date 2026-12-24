// @vitest-environment node
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { fieldwatchAi, offReason, sharedWithEngine } from "../server/ai/index.js";
import { FEATURES } from "../server/ai/features.js";

const KEY = { FIELDWATCH_ANTHROPIC_API_KEY: "test-key-not-real" };
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function request(body, { method = "POST", url = "/comment", address = "127.0.0.1", headers = {} } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  return Object.assign(req, {
    method, url, socket: { remoteAddress: address },
    headers: { host: "localhost:5175", "content-type": "application/json", "x-fieldwatch-ai": "1", "sec-fetch-site": "same-origin", ...headers },
  });
}
function response() {
  const res = { statusCode: 0, headers: {}, setHeader: (k, v) => (res.headers[k] = v), end: (s) => (res.body = JSON.parse(s)) };
  return res;
}
function fakeClient(answer) {
  const create = vi.fn(async () => ({
    model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 120 },
    content: [{ type: "text", text: JSON.stringify(answer) }],
  }));
  return { beta: { messages: { create } } };
}
const BODY = {
  action: "DISMISS",
  flag: { title: "Deliveries at unusual hours", rule_id: "R-HOURS-01", severity: "medium", measured: 6, threshold: 4, explanation: "W-00000000AB made 6 deliveries outside hours." },
  choices: { reason: "GPS error" },
  comments: [{ field: "note", text: "ok" }, { field: "finding", text: "not a field of this step" }],
};

test("the facts sent are picked field by field, without the worker", () => {
  const i = FEATURES.comment.input(BODY);
  expect(i.comments).toEqual([{ field: "note", text: "ok" }]);
  expect(i.flag.explanation).toBe("the worker made 6 deliveries outside hours.");
  expect(i.choices).toEqual({ dismiss_reason: "GPS error" });
  expect(() => FEATURES.comment.input({ action: "DELETE", comments: [{ field: "note", text: "x" }] })).toThrow(/Unknown flag step/);
  expect(() => FEATURES.comment.input({ action: "CLOSE", comments: [] })).toThrow(/no comment/);
});

test("a comment Claude skipped is 'not checked', never 'fits'", () => {
  const i = FEATURES.comment.input({ action: "CONFIRM", comments: [{ field: "finding", text: "Stock card shows 40 packs." }, { field: "note", text: "ok" }] });
  const out = FEATURES.comment.check({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what you checked." }] }, i);
  expect(out.comments).toEqual([
    { field: "finding", verdict: null, reason: "" },
    { field: "note", verdict: "too_vague", reason: "Say what you checked." },
  ]);
});

test("the check is off for engine data unless switched on", () => {
  expect(offReason({})).toMatch(/No FIELDWATCH_ANTHROPIC_API_KEY/);
  expect(offReason({ ...KEY })).toBeNull();
  expect(offReason({ ...KEY, VITE_USE_MOCK: "false" })).toMatch(/off for engine data/);
  expect(offReason({ ...KEY, VITE_USE_MOCK: "false", FIELDWATCH_AI_REAL_COMMENTS: "on" })).toBeNull();
});

test("one call: Opus 5.5, a schema limited to the fields sent, then a cached repeat", async () => {
  const client = fakeClient({ comments: [{ field: "note", verdict: "too_vague", reason: "Say what showed it was a GPS error." }] });
  const ai = fieldwatchAi(KEY, { client });
  const res = response();
  await ai.handle(request(BODY), res, log);
  expect(res.statusCode).toBe(200);
  expect(res.body.comments).toEqual([{ field: "note", verdict: "too_vague", reason: "Say what showed it was a GPS error." }]);
  const params = client.beta.messages.create.mock.calls[0][0];
  expect(params.model).toBe("claude-opus-5-5");
  expect(params.fallbacks).toBe("default");
  expect(params.output_config.format.schema.properties.comments.items.properties.field.enum).toEqual(["note"]);
  expect(params.messages[0].content).not.toMatch(/W-00000000AB/);

  const again = response();
  await ai.handle(request(BODY), again, log);
  expect(again.body.meta).toMatchObject({ cached: true, cost_usd: 0 });
  expect(client.beta.messages.create).toHaveBeenCalledTimes(1);
});

test("calls from another computer or another site are refused", async () => {
  const ai = fieldwatchAi(KEY, { client: fakeClient({ comments: [] }) });
  await expect(ai.handle(request(BODY, { address: "192.0.2.50" }), response(), log)).rejects.toThrow(/only for this computer/);
  await expect(ai.handle(request(BODY, { headers: { "sec-fetch-site": "cross-site" } }), response(), log)).rejects.toThrow(/own pages/);
  await expect(ai.handle(request(BODY, { headers: { "x-fieldwatch-ai": "" } }), response(), log)).rejects.toThrow(/own pages/);
});

test("a shared check answers signed-in users only, comments only, within a limit for each and a total cost", async () => {
  const client = fakeClient({ comments: [{ field: "note", verdict: "fits", reason: "" }] });
  const engine = vi.fn(async (url, init) => {
    if (!url.endsWith("?tenantId=st")) return new Response(JSON.stringify({ Errors: [{ code: "TENANT_ID_INVALID" }] }), { status: 400 });
    const user = { "good-1": "u1", "good-2": "u2" }[JSON.parse(init.body).RequestInfo.authToken];
    return new Response(JSON.stringify(user ? { Supervisor: { userName: user } } : { Errors: [{}] }), { status: user ? 200 : 401 });
  });
  const real = { ...KEY, VITE_USE_MOCK: "false", FIELDWATCH_AI_REAL_COMMENTS: "on" };
  const make = (maxUsd, tenantId = "st") => fieldwatchAi(real, { client, shared: sharedWithEngine("http://engine.example", { tenantId, maxUsd, fetch: engine }) });
  const ai = make(1);
  const from = (token, text = "ok", extra = {}) => request({ ...BODY, comments: [{ field: "note", text }] }, { address: "192.0.2.50", ...extra, headers: { authorization: token && `Bearer ${token}`, ...extra.headers } });
  await expect(ai.handle(from(""), response(), log)).rejects.toMatchObject({ status: 401 });
  await expect(ai.handle(from("bad"), response(), log)).rejects.toMatchObject({ status: 401 });
  await expect(ai.handle(from("good-1", "ok", { headers: { "sec-fetch-site": "cross-site" } }), response(), log)).rejects.toMatchObject({ status: 403 });
  await expect(ai.handle(from("good-1", "ok", { url: "/dismiss" }), response(), log)).rejects.toMatchObject({ status: 404 });
  expect(client.beta.messages.create).not.toHaveBeenCalled();

  const status = response();
  await ai.handle(request(undefined, { method: "GET", url: "/status", address: "192.0.2.50" }), status, log);
  expect(status.body).toMatchObject({ enabled: true, features: ["comment"] });
  engine.mockClear();
  for (let n = 0; n < 6; n++) {
    const res = response();
    await ai.handle(from("good-1", `comment ${n}`), res, log);
    expect(res.statusCode).toBe(200);
  }
  expect(engine).toHaveBeenCalledTimes(1); // asked once a minute
  await expect(ai.handle(from("good-1", "one more"), response(), log)).rejects.toMatchObject({ status: 429 });
  await ai.handle(from("good-2", "another user"), response(), log);
  expect(JSON.stringify(client.beta.messages.create.mock.calls)).not.toContain("good-");
  expect(JSON.stringify(log.info.mock.calls)).not.toContain("good-");

  // An engine that refuses the call itself is not the same as a user who is not signed in.
  await expect(make(1, "wrong").handle(from("good-1"), response(), log)).rejects.toMatchObject({ status: 503 });

  const small = make(0.001);
  await small.handle(from("good-1", "first"), response(), log);
  await expect(small.handle(from("good-1", "second"), response(), log)).rejects.toThrow(/spending limit/);

  // Only a shared helper is put on a preview server, and it is never put on the dev server.
  expect([!!ai.configureServer, !!ai.configurePreviewServer]).toEqual([false, true]);
  const own = fieldwatchAi(KEY);
  expect([!!own.configureServer, !!own.configurePreviewServer]).toEqual([true, false]);
});

test("in engine mode the status says off and a check is refused", async () => {
  const ai = fieldwatchAi({ ...KEY, VITE_USE_MOCK: "false" }, { client: fakeClient({ comments: [] }) });
  const status = response();
  await ai.handle(request(undefined, { method: "GET", url: "/status" }), status, log);
  expect(status.body).toEqual({ enabled: false, reason: expect.stringMatching(/off for engine data/) });
  await expect(ai.handle(request(BODY), response(), log)).rejects.toMatchObject({ status: 503, code: "AI_OFF" });
});

test("dismiss suggestions: no user data reaches Claude, whatever the browser sends", async () => {
  const client = fakeClient({
    base: { BULK_ENTRY: "The receipt may be entered later.", GPS_ERROR: "Position does not change stock.", OTHER: "x", MADE_UP: "x" },
    suggestions: [
      { label: "Stock issue not yet accepted.", code: "OTHER", why: "It may be waiting in the app." },
      { label: "stock issue not yet accepted", code: "OTHER", why: "A repeat." },
      { label: "GPS error", code: "GPS_ERROR", why: "Already a base reason." },
      { label: "Unknown code", code: "MADE_UP", why: "x" },
      { label: "Recorded on another phone", code: "SHARED_DEVICE", why: "Two people may share one phone." },
    ],
  });
  const ai = fieldwatchAi(KEY, { client });
  const flag = {
    id: 987654, tenantId: "TENANT-X", ruleId: "R-LOAD-01", severity: "high", measured: 18.5, threshold: 5,
    title: "SECRET title", explanation: "SECRET W-00000000AB", innocentReason: "SECRET", workerRef: "W-00000000AB", workerName: "SECRET distributor", areaPath: "SECRET/a1/", areaName: "SECRET ward",
    eventAt: 1781230000000, context: { finding: "SECRET Asha" }, trail: [{ actorLabel: "SECRET Asha", comments: "SECRET" }],
    evidence: { given_out: 242, never_issued: false, product: "SECRET-P", last_given_at: "2026-06-12T04:28:00Z", received_accepted: "SECRET Asha", latitude: 17.123456, beneficiary_name: "SECRET Asha" },
  };
  const res = response();
  await ai.handle(request({ flag, comments: "SECRET" }, { url: "/dismiss" }), res, log);
  expect(res.body.reasons).toEqual({ BULK_ENTRY: "The receipt may be entered later.", GPS_ERROR: "Position does not change stock." });
  expect(res.body.suggestions).toEqual([
    { label: "Stock issue not yet accepted", code: "OTHER", why: "It may be waiting in the app." },
    { label: "Recorded on another phone", code: "SHARED_DEVICE", why: "Two people may share one phone." },
  ]);
  const params = client.beta.messages.create.mock.calls[0][0];
  expect(JSON.stringify(params)).not.toMatch(/SECRET|Asha|W-0000|987654|TENANT-X|17\.123|1781230000000|2026-06-12/);
  expect(JSON.parse(params.messages[0].content)).toEqual({
    check: "More stock given out than received", severity: "high", measured: 18.5, limit: 5, measured_is: expect.any(String),
    possible_innocent_reason: expect.any(String), counts: { given_out: 242, never_issued: false },
  });
  await expect(ai.handle(request({ flag: { ...flag, ruleId: "R-NEW-01" } }, { url: "/dismiss" }), response(), log)).rejects.toMatchObject({ status: 422 });
});

test("phone numbers, emails and worker codes are taken out of a typed comment", () => {
  const sent = FEATURES.comment.input({ action: "DISMISS", comments: [{ field: "note", text: "Called +91 98765 43210 and a.b@c.org about W-00000000AB, distributor_07, on 2026-06-12: 28 visits, 20 allowed." }] });
  expect(sent.comments[0].text).toBe("Called [number removed] and [email removed] about the worker, the worker, on 2026-06-12: 28 visits, 20 allowed.");
});
