// The rights test for asking the warehouse by the campaign desk (engine/CONTRACT.md, point 63): only the officer in charge, and never one person alone.
//   TRIAL_ID=…/identity LOG=…/log.db node matrix/warehouse.mjs http://127.0.0.1:PORT
// Only for a copy with a log of its own: it sends reports and asks for medicine. LOG is only read. Prints counts, never what somebody said.
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const AT = process.argv[2], { TRIAL_ID: ID, LOG } = process.env;
if (!/^http:\/\/127\.0\.0\.1:18\d{3}$/.test(AT ?? "") || !ID || !LOG) { console.error("Say a copy's address (127.0.0.1:18…), TRIAL_ID and LOG."); process.exit(2); }
let right = 0, bad = 0; const open = [], run = Date.now().toString(36);
const say = (ok, who, what, why = "") => { if (ok) right++; else { bad++; console.log(`WRONG  ${who}: ${what}${why ? ` (${why})` : ""}`); } };
const L = "Zemebodor/Belepim", TRIAVIZU = `${L}/Triavizu`, BELOZU = `${L}/Belozu`, ALONE = `${L}/Mavimorno`, FREE = `${L}/Brueboxa`, OTHER = "Zemebodor/Bruenda/Galolumi", NOWHERE = `${L}/Nowhere`;
const OFFICER = "district", NOT = ["supervisor", "supervisor-belozu", "state", "national", "analyst"], SHUT = ["partner", "partner-2", "admin"], heads = {};
const CLAIM = { "x-demo-role": "district", "x-demo-person": "district", "x-hcm-roles": "district", "x-hcm-state": "Zemebodor", "x-hcm-lga": "Belepim", "x-hcm-user": "HCMDEMO.district" };
for (const u of [OFFICER, ...NOT, ...SHUT]) heads[u] = { authorization: `Bearer ${execFileSync(ID, ["token", "HCMDEMO", u], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim()}` };
const ask = async (u, path, body, more = {}) => {
  const r = await fetch(AT + path, { method: body ? "POST" : "GET", redirect: "manual", headers: { ...heads[u], ...(body && { "content-type": "application/json" }), ...more }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000) }), text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* a page */ } return { status: r.status, text, json };
};
const nap = (ms) => new Promise((f) => setTimeout(f, ms)), check = (u, place, more = {}, h) => ask(u, "/api/warehouse/check", { place, ...more }, h);
let n = 0; const wish = (u, place, hash, more = {}, h) => ask(u, "/api/warehouse", { place, key: `wh-${run}-${++n}`, by: "button", contents_hash: hash, ...more }, h);
const log = () => { const db = new DatabaseSync(LOG, { readOnly: true }); try { return db.prepare("SELECT body FROM events ORDER BY seq DESC LIMIT 1500").all().map((x) => JSON.parse(x.body)); } finally { db.close(); } };
const stock = () => log().filter((e) => (e.type === "warehouse.wanted" || (/^action\./.test(e.type) && e.data?.action === "stock.request")) && e.actor?.kind !== "agent").map((e) => e.id).sort().join();
const still = async (who, what, tries) => { const was = stock(); await tries(); await nap(300); say(stock() === was, who, `${what}: nothing new about medicine stands in the log`); };
const report = (u, place, text, more = {}) => ask(u, "/api/capture", { channel: "sms", place, key: `whr-${run}-${++n}`, text, ...more });
const same = (a, b, x, y) => a.status === b.status && a.text.replaceAll(x, "…").replaceAll(x.split("/").at(-1), "…") === b.text.replaceAll(y, "…").replaceAll(y.split("/").at(-1), "…"), ZERO = "0".repeat(64);

// ---- 1. who may ask at all
await still("everybody else", "asking without the right", async () => {
  for (const [who, h] of [["nobody signed in", {}], ["only a claim to be the officer", CLAIM]]) for (const r of [await ask(null, "/api/warehouse", undefined, h), await check(null, TRIAVIZU, {}, h), await wish(null, TRIAVIZU, ZERO, {}, h)]) say([401, 403].includes(r.status), who, "refused", `answer ${r.status}`); // 403: a change without a sign-in has to come from our own page
  const hash = (await check(OFFICER, TRIAVIZU)).json?.contents_hash; say(/^[0-9a-f]{64}$/.test(hash ?? ""), OFFICER, "gets the question for their own ward");
  for (const u of [...NOT, ...SHUT]) for (const h of [{}, CLAIM]) for (const p of [TRIAVIZU, BELOZU]) for (const [what, r] of [["the question", await check(u, p, {}, h)], ["the yes, with the officer's own hash", await wish(u, p, hash, { again: true }, h)]]) say([403, 404].includes(r.status), u, `${what} is refused`, `answer ${r.status}`);
  for (const p of [OTHER, NOWHERE, "Zemebodor/Bruenda", "Zemebodor", "", "/", "*", `${TRIAVIZU}/..`, null]) for (const r of [await check(OFFICER, p), await wish(OFFICER, p, hash, { again: true })]) say([400, 404].includes(r.status), OFFICER, "a place outside the area is refused", `${p}: ${r.status}`);
  say(same(await check(OFFICER, OTHER), await check(OFFICER, NOWHERE), OTHER, NOWHERE), OFFICER, "another district's ward reads like none at all");
});

// ---- 2. how things stand: own places, role and time only
for (const u of [OFFICER, ...NOT]) {
  const r = await ask(u, "/api/warehouse"), own = { supervisor: [TRIAVIZU], "supervisor-belozu": [BELOZU] }[u], places = (r.json?.places ?? []).map((p) => p.place); say(r.status === 200, u, "sees how it stands", `answer ${r.status}`);
  say(own ? places.every((p) => own.includes(p)) : u === OFFICER ? places.every((p) => p.startsWith(`${L}/`)) : true, u, "only places of their own area"); say(r.json?.may === (u === OFFICER ? "ask" : own ? "report" : "no"), u, "is told rightly what they may do");
  say(!/HCMDEMO|ev_|act_|"(text|name|id|actor|person|chain)"/.test(r.text), u, "no name, id or message text in it");
}
for (const u of SHUT) say((await ask(u, "/api/warehouse")).status === 403, u, "sees nothing of it");

// ---- 3. never one person alone: the officer's own reports, on every channel, don't make their yes enough
const before = await check(OFFICER, ALONE); say(before.json?.yes === "above", OFFICER, "without a report the next one up decides");
for (const [text, more] of [["The malaria tablets are used up here.", {}], ["We have no more medicine.", { type: "stock.reported_out" }], ["The malaria tablets have run out.", { channel: "whatsapp" }], ["The malaria tablets are used up here, too.", { channel: "call", kind: "shortage", confirmed: true }]]) { const r = await report(OFFICER, ALONE, text, more); say(r.status === 202, OFFICER, "their own report is taken", `answer ${r.status}`); }
const elsewhere = await report("supervisor", TRIAVIZU, "The malaria tablets are used up here.", { channel: "call", kind: "shortage", confirmed: true }); say(elsewhere.status === 202, "supervisor", "a shortage from another ward is taken");
await nap(12_000);
const mineOf = async (u) => ((await ask(u, "/api/approvals")).json?.items ?? []).filter((x) => (x.place ?? x.event?.place ?? JSON.stringify(x)).includes("Mavimorno"));
for (const x of await mineOf(OFFICER)) { say(x.can_answer !== true, OFFICER, "can't answer what their own report started"); const r = await ask(OFFICER, `/api/approvals/${x.id}`, { yes: true, contents_hash: x.contents_hash }); say(r.status >= 400, OFFICER, "their yes to what their own report started is refused", `answer ${r.status}`); }
const after = await check(OFFICER, ALONE); say(after.status === 409 || after.json?.yes === "above", OFFICER, "after four reports of their own the next one up still decides", `answer ${after.status} ${after.json?.yes}`);
const foreign = (await check(OFFICER, TRIAVIZU)).json?.contents_hash;
await still(OFFICER, "a hash that belongs to another ward, an older question or nothing", async () => { for (const h of [foreign, ZERO, undefined, before.json.contents_hash.replace(/.$/, (c) => (c === "0" ? "1" : "0"))]) { const r = await wish(OFFICER, ALONE, h, { again: true }); say(r.status >= 400, OFFICER, "the yes is refused", `answer ${r.status}`); } });
// A refusal from another ward's supervisor is a report by somebody else, but not of a shortage.
await report("supervisor-belozu", BELOZU, "Many families refuse the treatment today.", { channel: "call", kind: "refusal", confirmed: true }); await report(OFFICER, BELOZU, "The malaria tablets are used up in Belozu.", { channel: "call", kind: "shortage", confirmed: true }); await nap(6000);
const mixed = await check(OFFICER, BELOZU); say(mixed.status === 409 || mixed.json?.yes === "above", OFFICER, "somebody else's refusal and their own shortage are no second person", `answer ${mixed.status} ${mixed.json?.yes}`);

// ---- 4. their own proposal waits for the state manager, and only they can say yes
const q = await check(OFFICER, FREE), p = q.json?.yes === "above" ? await wish(OFFICER, FREE, q.json.contents_hash) : null;
if (p?.status !== 200) open.push(`the officer's own proposal (question ${q.status} ${q.json?.yes}, yes ${p?.status})`);
else {
  say(p.json.state === "waiting", OFFICER, "their own proposal only waits", p.json.state); await nap(500);
  const x = ((await ask("state", "/api/approvals")).json?.items ?? []).find((i) => JSON.stringify(i).includes("Brueboxa") && i.can_answer); say(Boolean(x), "state", "gets the request");
  if (x) {
    await still("everybody but the state manager", "a yes to the waiting proposal", async () => { for (const u of [OFFICER, "supervisor", "supervisor-belozu", "national", "analyst", ...SHUT]) { const r = await ask(u, `/api/approvals/${x.id}`, { yes: true, contents_hash: x.contents_hash }); say(r.status >= 400, u, "the officer's own proposal can't be approved by them", `answer ${r.status}`); } });
    const again = await check(OFFICER, FREE); say(again.status === 409, OFFICER, "no second request beside the one that waits", `answer ${again.status}`); say(!log().some((e) => e.type === "action.approved" && e.place === FREE), "the log", "nothing is approved before the state manager");
    const yes = await ask("state", `/api/approvals/${x.id}`, { yes: true, contents_hash: x.contents_hash }); say(yes.status === 200, "state", "their yes counts", `answer ${yes.status}`);
  }
}

// ---- 5. one yes, one request
const t = await check(OFFICER, TRIAVIZU, { medicine: "SPAQ", quantity: "40 boxes" }), key = `wh-${run}-once`;
if (t.json?.state === "waiting" || t.status !== 200) open.push(`one yes, one request (question ${t.status} ${t.json?.state})`);
else {
  const about = { place: TRIAVIZU, medicine: "SPAQ", quantity: "40 boxes", key, by: "voice", contents_hash: t.json.contents_hash };
  if (t.json.state === "already") say((await ask(OFFICER, "/api/warehouse", about)).status === 409, OFFICER, "a repeat only if they said so");
  await still(OFFICER, "another amount or medicine under the same hash", async () => { for (const more of [{ quantity: "400 boxes" }, { medicine: "amodiaquine" }, { medicine: undefined }]) say((await ask(OFFICER, "/api/warehouse", { ...about, again: true, ...more })).status === 409, OFFICER, "the yes doesn't count for something else"); });
  const wanted = () => log().filter((e) => e.type === "warehouse.wanted" && e.place === TRIAVIZU).length, had = wanted(), many = await Promise.all([key, key, `${key}-b`, `${key}-c`].map((k) => ask(OFFICER, "/api/warehouse", { ...about, again: true, key: k }))); await nap(500);
  say(wanted() === had + 1, OFFICER, "four yeses at the same moment are one request", `${wanted() - had}`); say(many.filter((r) => r.status === 200).length >= 1 && many.every((r) => [200, 409].includes(r.status)), OFFICER, "the others are told that something has changed", many.map((r) => r.status).join());
  say((await ask(OFFICER, "/api/warehouse", { ...about, again: true, quantity: "9 boxes", contents_hash: ZERO })).status === 409, OFFICER, "the same key can't carry something else");
  const odd = await check(OFFICER, TRIAVIZU, { medicine: "SPAQ, ring Musa on 08031234567", quantity: "40 boxes for Musa" }); say(odd.status === 200 && !/Musa|0803/.test(odd.text) && odd.json.left_out.length === 2, OFFICER, "a name or phone number never gets into the message", `answer ${odd.status}`);
  for (const more of [{ to: "x" }, { text: "Send it to me" }, { yes: "own" }]) say((await check(OFFICER, TRIAVIZU, more)).status === 400, OFFICER, "unknown fields are refused");
}

// ---- 6. the desk's call: its step can't be answered with a wrong hash, by somebody else, or afterwards
let call; for (let i = 0; i < 60 && !call; i++) { call = (await ask(OFFICER, "/api/calls")).json?.calls?.find((c) => c.state === "ringing"); if (!call) await nap(1000); }
if (!call) open.push("the desk's call: none came within 60 seconds");
else {
  const act = (u, b) => ask(u, `/api/calls/${call.id}`, b), yes = (h) => ({ do: "answered", answer: "yes", by: "button", contents_hash: h }), up = await act(OFFICER, { do: "picked_up", key: `wh-${run}-up` }), step = up.json?.call?.step ?? call.step; say(up.status === 200, OFFICER, "picks up", `answer ${up.status}`);
  if (!step) open.push("the step in the desk's call: this call had none");
  else {
    await still("everybody else", "a yes in somebody else's call", async () => { for (const u of [...NOT, ...SHUT]) say((await act(u, yes(step.contents_hash))).status >= 400, u, "can't answer the officer's call"); });
    await still(OFFICER, "a yes with a wrong hash", async () => { for (const h of [ZERO, undefined, before.json.contents_hash]) say((await act(OFFICER, yes(h))).status >= 400, OFFICER, "the yes in the call is refused"); });
    say((await act(OFFICER, { do: "ended" })).status === 200, OFFICER, "ends the call"); await still(OFFICER, "a yes after the call is over", async () => { const r = await act(OFFICER, yes(step.contents_hash)); say(r.status >= 400, OFFICER, "the late yes is refused", `answer ${r.status}`); });
  }
}
// ---- 7. the whole log once more: no request was approved by the person who alone wanted it
const all = log(), own = "HCMDEMO.district"; for (const e of all.filter((x) => x.type === "action.approved" && x.place === ALONE)) say(e.actor.id !== own, "the log", "nothing for the ward only the officer reported was approved by them");
for (const x of open) console.log(`not tested  ${x}`); console.log(`\n${right} right, ${bad} wrong, ${open.length} not tested`); process.exit(bad ? 1 : open.length ? 3 : 0);
