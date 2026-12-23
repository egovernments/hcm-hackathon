// @vitest-environment node
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { fieldwatchAi, offReason } from "../server/ai/index.js";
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
  await expect(ai.handle(request(BODY, { address: "172.16.2.50" }), response(), log)).rejects.toThrow(/only for this computer/);
  await expect(ai.handle(request(BODY, { headers: { "sec-fetch-site": "cross-site" } }), response(), log)).rejects.toThrow(/own pages/);
  await expect(ai.handle(request(BODY, { headers: { "x-fieldwatch-ai": "" } }), response(), log)).rejects.toThrow(/own pages/);
});

test("in engine mode the status says off and a check is refused", async () => {
  const ai = fieldwatchAi({ ...KEY, VITE_USE_MOCK: "false" }, { client: fakeClient({ comments: [] }) });
  const status = response();
  await ai.handle(request(undefined, { method: "GET", url: "/status" }), status, log);
  expect(status.body).toEqual({ enabled: false, reason: expect.stringMatching(/off for engine data/) });
  await expect(ai.handle(request(BODY), response(), log)).rejects.toMatchObject({ status: 503, code: "AI_OFF" });
});
