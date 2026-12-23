// The engine's v1 calls: request shapes, error codes and the live stream.
// The engine is faked at fetch(). All records here are made up.
import { beforeEach, expect, test, vi } from "vitest";

const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
let answers, sent, S, errors, readEvents;

beforeEach(async () => {
  vi.stubEnv("VITE_USE_MOCK", "false");
  vi.stubEnv("VITE_API_BASE", "");
  vi.resetModules();
  sent = [];
  answers = {};
  vi.stubGlobal("fetch", async (url, options) => {
    sent.push({ url, ...options });
    const answer = answers[url.split("?")[0]];
    return answer ? answer() : reply(404, { status: 404, error: "Not Found" });
  });
  S = (await import("../src/services/fieldwatch/FieldWatchService.js")).FieldWatchService;
  errors = await import("../src/services/errors.js");
  ({ readEvents } = await import("../src/services/fieldwatch/stream.js"));
});
const last = () => ({ url: sent.at(-1).url, body: JSON.parse(sent.at(-1).body) });
const FLAG = { id: 7, tenantId: "st", rowVersion: 3, status: "IN_REVIEW" };

test("the flag list sends its criteria in the body, and page and size in the address", async () => {
  answers["/fieldwatch/flag/v1/_search"] = () => reply(200, { TotalCount: 61, Flags: [{ id: 1 }] });
  const page = await S.flags({ status: ["NEW", "IN_REVIEW"], areaPath: "d1/b1/" }, 50);
  expect(page).toMatchObject({ TotalCount: 61, Flags: [{ id: 1 }], offset: 50 });
  const { url, body } = last();
  expect(url).toBe("/fieldwatch/flag/v1/_search?limit=20&offset=50");
  expect(body.Flag).toEqual({ status: ["NEW", "IN_REVIEW"], areaPath: "d1/b1/" });
  expect(body.RequestInfo).toMatchObject({ apiId: "fieldwatch", ver: "1.0" });
});

test("the search box reads every flag, 200 at a time, and keeps one that comes twice once", async () => {
  const pages = { 0: [{ id: 1 }, { id: 2 }], 200: [{ id: 2 }, { id: 3 }], 400: [{ id: 4 }] };
  answers["/fieldwatch/flag/v1/_search"] = () => reply(200, { TotalCount: 401, Flags: pages[new URL(sent.at(-1).url, "http://x").searchParams.get("offset")] });
  const { Flags } = await S.allFlags({ status: ["NEW"] });
  expect(Flags.map((f) => f.id)).toEqual([1, 2, 3, 4]);
  expect(sent.map((r) => r.url.split("?")[1])).toEqual(["limit=200&offset=0", "limit=200&offset=200", "limit=200&offset=400"]);
});

test("one flag is a search by id; no match is NON_EXISTENT_ENTITY", async () => {
  answers["/fieldwatch/flag/v1/_search"] = () => reply(200, { TotalCount: 0, Flags: [] });
  await expect(S.flag("9")).rejects.toMatchObject({ code: "NON_EXISTENT_ENTITY" });
  expect(last().body.Flag).toEqual({ id: [9] });
});

test("a move sends the flag's key, the changed notes and the workflow", async () => {
  answers["/fieldwatch/flag/v1/_update"] = () => reply(200, { Flag: { ...FLAG, status: "DISMISSED", rowVersion: 4 } });
  const saved = await S.transition({ ...FLAG, title: "not sent" }, { action: "DISMISS", reasonCode: "GPS_ERROR", comments: "Phone had no signal." }, { finding: "x" });
  expect(saved).toMatchObject({ status: "DISMISSED", rowVersion: 4 });
  expect(last().body).toMatchObject({
    Flag: { id: 7, tenantId: "st", rowVersion: 3, context: { finding: "x" } },
    workflow: { action: "DISMISS", reasonCode: "GPS_ERROR", comments: "Phone had no signal." },
  });
  expect(last().body.Flag.title).toBeUndefined();
});

test("saving notes alone sends no workflow", async () => {
  answers["/fieldwatch/flag/v1/_update"] = () => reply(200, { Flag: FLAG });
  await S.updateContext(FLAG, { note: "Called the worker." });
  expect(last().body.workflow).toBeUndefined();
  expect(last().body.Flag).toEqual({ id: 7, tenantId: "st", rowVersion: 3, context: { note: "Called the worker." } });
});

test("an error is told apart by its code, with the fields to mark", async () => {
  answers["/fieldwatch/flag/v1/_update"] = () => reply(400, {
    ResponseInfo: { status: "failed" },
    Errors: [{ code: "MISSING_FIELD", message: "Fill in the marked fields.", params: ["workflow.comments", "context.finding"] }],
  });
  const e = await S.transition(FLAG, { action: "DISMISS" }).catch((x) => x);
  expect(e).toMatchObject({ status: 400, code: "MISSING_FIELD", message: "Fill in the marked fields." });
  expect(errors.isCode(e, ...errors.FIELD_CODES)).toBe(true);
  expect(e.fields.map(errors.fieldName)).toEqual(["comments", "finding"]);
  expect(errors.notBuilt(e)).toBe(false);
});

test("a stale row version is one of the codes that reload the flag", async () => {
  answers["/fieldwatch/flag/v1/_update"] = () => reply(400, { Errors: [{ code: "MISMATCHED_ROW_VERSION", message: "Someone else changed this flag.", params: null }] });
  const e = await S.updateContext(FLAG, {}).catch((x) => x);
  expect(errors.isCode(e, ...errors.CHANGED_CODES)).toBe(true);
});

test("a call the engine does not have yet is 'not built', not an error to show", async () => {
  const e = await S.metrics().catch((x) => x);
  expect(errors.notBuilt(e)).toBe(true);
  expect(e.message).toBe("The engine does not have POST /fieldwatch/metrics/v1/_search yet.");
});

test("rule calls wrap the rule, and a decision carries its comments", async () => {
  answers["/fieldwatch/rule/v1/_update"] = () => reply(200, { Rule: { id: "R-RATE-01", version: 2, status: "ACTIVE" } });
  await S.decideRule({ id: "R-RATE-01", version: 2, title: "not sent" }, "ACTIVATE", "Agreed with the SMEs.");
  expect(last().body).toMatchObject({ Rule: { id: "R-RATE-01", version: 2 }, workflow: { action: "ACTIVATE", comments: "Agreed with the SMEs." } });
  expect(last().body.Rule.title).toBeUndefined();
  answers["/fieldwatch/rule/v1/_search"] = () => reply(200, { TotalCount: 0, Rules: [] });
  await S.ruleVersions("R-RATE-01");
  expect(last().body.Rule).toEqual({ id: ["R-RATE-01"], includeHistory: true });
});

/** A fetch body that hands out the given chunks. */
const bodyOf = (chunks) => new Response(new ReadableStream({
  start(c) {
    for (const s of chunks) c.enqueue(new TextEncoder().encode(s));
    c.close();
  },
})).body;

test("the stream reader puts split messages together and skips broken ones", async () => {
  const got = [];
  await readEvents(bodyOf([
    "event:flag\ndata:{\"id\":1,\"change\":\"created\",",
    "\"status\":\"NEW\",\"rowVersion\":1}\n\n:keep-alive\n\n",
    "event: flag\r\ndata: {\"id\":2,\"change\":\"updated\",\"status\":\"CLOSED\",\"rowVersion\":5}\r\n\r\n",
    "event:flag\ndata:{broken\n\n",
  ]), (type, data) => got.push([type, data]));
  expect(got).toEqual([
    ["flag", { id: 1, change: "created", status: "NEW", rowVersion: 1 }],
    ["flag", { id: 2, change: "updated", status: "CLOSED", rowVersion: 5 }],
  ]);
});
