// Which of the chat's sentences the desk may say, and with whose sign-in it asks. The chat is played here; its real answers are tried on a copy.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { makeFigures, spoken } from "../lib/figures.mjs";

const fig = (shown) => ({ answer: "a1", label: "Children treated", shown, place: "Belozu" });
const text = (t, result = "agrees", figures = [], more = {}) => ({ type: "text", id: "m1", text: t, check: { result, figures, ...more } });
const card = { type: "answer", id: "a1", how: { dates: "29 to 31 August 2026" } }, done = { type: "done", why: "finished" };

test("two checked sentences at most, with their numbers and days", () => {
  const r = spoken([card, text("Belozu reached 53.3% from 29 to 31 August 2026. ", "agrees", [fig("53.3%")]), text("424 children were treated. ", "agrees", [fig("424")]), text("It was 80.6% overall.", "agrees", [fig("80.6%")]), done]);
  assert.deepEqual(r, { ok: true, text: "Belozu reached 53.3% from 29 to 31 August 2026. 424 children were treated.", numbers: ["53.3%", "424"], asOf: "29 to 31 August 2026" });
});
test("a sentence without days gets the look-up's own", () => assert.equal(spoken([card, text("In Belozu, 424 children were treated.", "agrees", [fig("424")]), done]).text, "In Belozu, 424 children were treated. That is for 29 to 31 August 2026."));
test("what the chat marks as not checked is never said; its numbers put in by the server are", () => {
  assert.equal(spoken([card, text("Belozu did badly, at 53.3%.", "unchecked", [fig("53.3%")]), done]).code, "NO_FIGURE");
  assert.equal(spoken([card, text("Stock would last 3.6 days on 29 August.", "unchecked", [fig("3.6")], { figuresRight: true }), done]).ok, true);
});
test("a few boxes or doses are said, a few people are not", () => {
  assert.equal(spoken([card, text("Belozu had 4 doses left on 29 August.", "agrees", [{ ...fig("4"), things: true }]), done]).text, "Belozu had 4 doses left on 29 August.");
  assert.equal(spoken([card, text("4 children were referred on 29 August.", "agrees", [fig("4")]), done]).code, "SMALL");
});
test("outside the area, for partners, small counts and questions back: no number, and no hint of one", () => {
  const n = text("Belozu reached 53.3%.", "agrees", [fig("53.3%")]);
  for (const [events, code] of [[[card, n, { type: "text", id: "outside", text: "I can't find Kelodor in your area.", check: { result: "plain" } }, done], "OUTSIDE"], [[text("Not shown to partners.", "unchecked"), done], "NOT_FOR_YOU"], [[text("I can't do that: Figures by day: Not shown to partners.", "plain"), done], "NOT_FOR_YOU"],
    [[card, text("3 children were referred.", "agrees", [fig("3")]), done], "SMALL"], [[{ type: "choices", text: "Which?", options: [] }, done], "UNCLEAR"], [[card, n], "DOWN"], [[{ type: "error", code: "DAY_LIMIT" }, done], "DOWN"]]) {
    const r = spoken(events); assert.deepEqual([r.ok, r.code], [false, code]); assert.doesNotMatch(r.say, /\d|Kelodor|partner/);
  }
});

const chat = async (answer, run) => {
  const seen = [], s = createServer(async (req, res) => { let b = ""; for await (const c of req) b += c; seen.push({ headers: req.headers, method: req.method, body: b ? JSON.parse(b) : null }); answer(res); });
  await new Promise((r) => s.listen(0, "127.0.0.1", r)); try { await run(`http://127.0.0.1:${s.address().port}`, seen); } finally { s.closeAllConnections(); s.close(); }
};
test("asked with the caller's own sign-in, about their place", () => chat((res) => res.end([card, text("424 children were treated by 31 August.", "agrees", [fig("424")]), done].map((e) => JSON.stringify(e)).join("\n")), async (url, seen) => {
  const r = await makeFigures({ url, headers: async (p) => ({ authorization: `Bearer ${p}` }) }).ask({ question: "How many children?", place: "Zemebodor/Belepim/Belozu", proof: "theirs" });
  assert.equal(r.ok, true); assert.equal(seen[0].headers.authorization, "Bearer theirs"); assert.deepEqual(seen[0].body.context.scope.filters.map((f) => f.value), ["Zemebodor", "Belepim", "Belozu"]);
}));
test("nobody signed in: nothing is asked", () => chat((res) => res.end(), async (url, seen) => {
  const { ask, tool } = makeFigures({ url, headers: async () => null }); assert.equal(await tool({ proof: "old" }), null); assert.equal((await ask({ question: "x", proof: "old" })).code, "NOT_SIGNED_IN"); assert.equal((await ask({ question: "x" })).code, "NOT_SIGNED_IN"); assert.equal(seen.length, 0);
}));
test("refused, over the limit, too slow or stopped: said plainly", async () => {
  const headers = async () => ({ authorization: "Bearer t" }), body = (code) => JSON.stringify({ error: { code } });
  for (const [status, code, want] of [[401, "SIGN_IN", "NOT_SIGNED_IN"], [403, "NOT_FOR_YOU", "NOT_FOR_YOU"], [429, "YOUR_LIMIT", "BUSY"], [502, "MODEL_DOWN", "DOWN"]]) await chat((res) => { res.statusCode = status; res.end(body(code)); }, async (url) => assert.equal((await makeFigures({ url, headers }).ask({ question: "x", proof: "p" })).code, want));
  await chat(() => {}, async (url) => { assert.equal((await makeFigures({ url, headers, wait: 60 }).ask({ question: "x", proof: "p" })).code, "DOWN"); assert.equal((await makeFigures({ url, headers }).ask({ question: "x", proof: "p", signal: AbortSignal.timeout(60) })).code, "DOWN"); });
});

const filled = { figure: "treated", campaign: "", place: "", kind_of_place: "", from_day: "2026-08-31", to_day: "2026-08-31", question: "" };
test("a filled-in look-up goes to the chat as it is; without a place it gets the one the caller reports from", () => chat((res) => res.end([card, text("Treated in Belozu, on 31 August 2026: 424.", "agrees", [fig("424")]), done].map((e) => JSON.stringify(e)).join("\n")), async (url, seen) => {
  const { ask } = makeFigures({ url, headers: async () => ({ authorization: "Bearer t" }) }), place = "Zemebodor/Belepim/Belozu", proof = "p";
  assert.deepEqual((await ask({ look: { ...filled, place: "Kelodor" }, place, proof })).numbers, ["424"]); await ask({ look: filled, place, proof }); await ask({ look: { ...filled, figure: "", question: "Which ward was lowest?" }, place, proof });
  assert.deepEqual(seen.map((x) => [x.body.look?.place, x.body.look?.kind_of_place, x.body.message]), [["Kelodor", "", undefined], ["Belozu", "ward", undefined], [undefined, undefined, "Which ward was lowest?"]]);
  assert.equal((await ask({ look: { ...filled, figure: "" }, proof })).code, "UNCLEAR"); assert.equal(seen.length, 3);
}));
test("how to ask comes from the chat for this person, or there is nothing to offer", async () => {
  const headers = async () => ({ authorization: "Bearer t" }), given = { name: "look_up_figure", description: "d", input_schema: { type: "object" } };
  await chat((res) => res.end(JSON.stringify(given)), async (url, seen) => { assert.deepEqual(await makeFigures({ url, headers }).tool({ proof: "p" }), given); assert.equal(seen[0].method, "GET"); });
  await chat((res) => { res.statusCode = 403; res.end("{}"); }, async (url) => assert.equal(await makeFigures({ url, headers }).tool({ proof: "p" }), null));
});
