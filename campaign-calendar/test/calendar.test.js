import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { createApp } from "../app.js";
import { readForm, replyTo } from "../lib/ask.js";
import { openDraft } from "../lib/ask-add.js";
import { CHECKS, GROUPS, MEASURES } from "../lib/plan.js";
import { context as sample, problem, questions, searches, tableProblem } from "./questions.js";
import { copyFor, readSearch, runQuery, search } from "../lib/search.js";
import { CHECK as STEP_FIELDS, createKindReader, createPlanReader, createReader } from "../lib/claude.js";
import { districtFinder, parseCsv, readCampaignCsv, readDate } from "../lib/csv.js";
import { readUpload } from "../lib/files.js";
import { fetchFacts, progressOf } from "../lib/facts.js";
import { applyHcm, fetchHcm, fromHcm } from "../lib/hcm.js";
import { factsAbout, readAdvice } from "../lib/advice.js";
import { buildIcs, fold } from "../lib/ics.js";
import { createNotifier } from "../lib/notify.js";
import { findOverlaps, suggestClearDates } from "../lib/overlaps.js";
import { untangle } from "../lib/untangle.js";
import { busyStretches, equalWeeks, nestParts } from "../public/layout.js";
import { openStore } from "../lib/store.js";
import { seed, seedWorkers } from "../seed/seed.js";
import { findWorkers, kindOf, kmBetween } from "../lib/workers.js";
import { SheetProblem, fetchSheet, isPublic, sheetUrl } from "../lib/sheet.js";
import { isCalendar, readEvents } from "../lib/events.js";
import { toHtml } from "../lib/guide.js";

const TODAY = "2026-12-22";
const NOW = Date.parse(`${TODAY}T06:00:00Z`);
const c = (id, start, end, category = "Polio", districts = ["D1"], extra = {}) => ({ id, name: id, org: "Org", category, start, end, status: "planned", districts, updated: 0, ...extra });
const districts = [{ code: "D1", name: "Ashwati" }, { code: "D2", name: "Belur, North" }];

test("overlaps need a shared district and dates within the window", () => {
  const a = c("a", "2027-01-22", "2027-01-26");
  assert.equal(findOverlaps([a, c("b", "2027-01-26", "2027-01-30")], 0).length, 1);
  assert.equal(findOverlaps([a, c("b", "2027-01-27", "2027-01-30")], 0).length, 0);
  assert.equal(findOverlaps([a, c("b", "2027-02-02", "2027-02-03")], 7)[0].gap, 7);
  assert.equal(findOverlaps([a, c("b", "2027-02-03", "2027-02-04")], 7).length, 0);
  assert.equal(findOverlaps([a, c("b", "2027-01-22", "2027-01-26", "Polio", ["D2"])], 7).length, 0);
  assert.equal(findOverlaps([a, c("b", "2027-01-22", "2027-01-26", "Polio", ["D1"], { status: "cancelled" })], 7).length, 0);
});

test("a long early campaign still meets a late one when others sit between them", () => {
  const list = [c("long", "2027-01-01", "2027-03-01"), c("mid", "2027-01-05", "2027-01-06", "Polio", ["D2"]), c("late", "2027-02-20", "2027-02-22")];
  assert.deepEqual(findOverlaps(list, 7).map((o) => o.key), ["late|long"]);
});

test("overlaps are explained as a clash or a chance to combine", () => {
  const type = (x, y) => findOverlaps([c("a", "2027-01-22", "2027-01-26", x), c("b", "2027-01-23", "2027-01-27", y)], 7)[0];
  assert.equal(type("Polio", "Polio").type, "clash");
  assert.match(type("Polio", "Polio").reason, /same thing/);
  assert.doesNotMatch(type("Polio", "Polio").reason, /\d{4}-\d{2}/); // dates are written for people
  assert.equal(type("Vitamin A", "Measles-rubella").type, "combine");
  assert.equal(type("HPV vaccination", "Polio").type, "clash");
});

test("clear dates are the nearest that overlap nothing and are not in the past", () => {
  const busy = [c("a", "2027-01-20", "2027-01-26")];
  const draft = { ...c("new", "2027-01-22", "2027-01-24"), id: null };
  assert.deepEqual(suggestClearDates(draft, busy, 7, TODAY), { start: "2027-01-10", end: "2027-01-12" });
  assert.deepEqual(suggestClearDates(draft, busy, 7, "2027-01-15"), { start: "2027-02-03", end: "2027-02-05" });
});

test("CSV handles quotes, line breaks, BOM and day-first dates", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n'), [["a", "b"], ['x, "y"', "1\n2"]]);
  assert.equal(readDate("22/01/2027"), "2027-01-22");
  assert.equal(readDate("31/02/2027"), null);
  const find = districtFinder(districts);
  const { rows } = readCampaignCsv('name,category,districts,start_date,end_date\nVit A,Vitamin A,"ashwati;Belur, North",22/01/2027,2027-01-26\nBad,Polio,Nowhere,2027-01-26,2027-01-22\n', find);
  assert.deepEqual(rows[0].value.districts, ["D1", "D2"]);
  assert.equal(rows[1].line, 3);
  assert.equal(rows[1].errors.length, 2);
  assert.match(readCampaignCsv("name,category\nx,y", find).fatal, /districts/);
});

test("HCM campaigns become common records", () => {
  const options = { timeZone: "Asia/Kolkata", districtLevel: "LGA", districts: [{ code: "D1", within: ["S"] }, { code: "D2", within: ["S"] }, { code: "X1", within: ["OTHER"] }] };
  const raw = { campaignNumber: "CMP-1", campaignName: "Nets", projectType: "Bednet", status: "created", startDate: Date.UTC(2027, 0, 22), endDate: Date.UTC(2027, 0, 26, 18, 29, 59), boundaries: [{ code: "D1", type: "LGA" }, { code: "W1", type: "Ward" }] };
  assert.deepEqual(fromHcm(raw, options), { reference: "CMP-1", name: "Nets", category: "Bednet distribution", start: "2027-01-22", end: "2027-01-26", status: "confirmed", source: "HCM", districts: ["D1"] });
  assert.deepEqual(fromHcm({ ...raw, boundaries: [{ code: "S", type: "State", includeAllChildren: true }] }, options).districts, ["D1", "D2"]);
  assert.deepEqual(fromHcm({ ...raw, boundaries: undefined }, options).districts, []);
  assert.equal(fromHcm({ ...raw, startDate: null }, options), null);
  assert.equal(fromHcm({ ...raw, campaignName: null }, options), null);
});

test("ICS uses exclusive end dates, escapes text and folds long lines", () => {
  const ics = buildIcs({ title: "T", campaigns: [c("a", "2027-01-22", "2027-01-26", "Polio", ["D1"], { name: "A, b; c\nBEGIN:VEVENT" })], overlaps: [], districtName: () => "ಬೆಳಗಾವಿ ".repeat(12) });
  assert.match(ics, /DTSTART;VALUE=DATE:20270122\r\nDTEND;VALUE=DATE:20270127/);
  assert.match(ics, /SUMMARY:A\\, b\\; c\\nBEGIN:VEVENT/);
  assert.equal(ics.match(/^BEGIN:VEVENT/gm).length, 1);
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  assert.equal(fold("x".repeat(200)).replaceAll("\r\n ", ""), "x".repeat(200));
});

const start = async (t, { readQuestion = null, writeQuery = null, readPlan = null, readKind = null, advise = null, fetchSheet, mail = true } = {}) => {
  const store = openStore(":memory:");
  const orgs = await seed(store, { today: TODAY });
  const inbox = [];
  const config = { timeZone: "Asia/Kolkata", windowDays: 7, publicUrl: "http://localhost" };
  const mailer = mail ? { sendMail: async (m) => { inbox.push(m); } } : null;
  const notifier = createNotifier({ store, mailer, from: "calendar@example.org", publicUrl: config.publicUrl, windowDays: 7, today: () => TODAY });
  const server = createApp({ store, notifier, config, readQuestion, writeQuery, readPlan, readKind, advise, fetchSheet, now: () => NOW });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = "";
    return async (method, path, body, headers = {}) => {
      const res = await fetch(base + path, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body && JSON.stringify(body) });
      if (res.headers.get("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
      const text = await res.text();
      return { status: res.status, text, headers: res.headers, json: /json/.test(res.headers.get("content-type")) ? JSON.parse(text) : null };
    };
  };
  const signedIn = async (name) => { const call = client(); assert.equal((await call("POST", "/api/login", { name, code: orgs.find((o) => o.name === name).code })).status, 200); return call; };
  return { store, inbox, notifier, client, signedIn, base, server };
};
const CAMPAIGN = { name: "New round", category: "Polio", districts: ["DEMO_SAGARA"], start: "2027-03-01", end: "2027-03-04", status: "planned" };

test("everyone can view, only the owner can edit, and HCM campaigns are read only", async (t) => {
  const { client, signedIn, store } = await start(t);
  const guest = client(), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  const { campaigns } = (await guest("GET", "/api/campaigns")).json;
  assert.ok(campaigns.some((x) => x.source === "HCM") && campaigns.some((x) => x.source !== "HCM"));
  assert.equal((await guest("POST", "/api/campaigns", CAMPAIGN)).status, 401);
  const { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json;
  assert.equal((await network("PUT", `/api/campaigns/${id}`, CAMPAIGN)).status, 403);
  assert.equal((await trust("PUT", `/api/campaigns/${campaigns.find((x) => x.source === "HCM").id}`, CAMPAIGN)).status, 403);
  assert.equal((await trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, end: "2027-03-05" })).json.result, "updated");
  assert.equal(store.campaigns().find((x) => x.id === id).end, "2027-03-05");
  assert.equal((await client()("POST", "/api/login", { name: "HCM", code: "" })).status, 401);
  assert.equal((await client()("POST", "/api/login", { name: "Child Health Trust", code: "wrong" })).status, 401);
});

test("a new partner joins in one step; the name cannot be taken twice", async (t) => {
  const call = (await start(t)).client();
  const forum = { name: "Village Health Forum", email: "forum@example.org", password: "river stones 9" };
  for (const [wrong, words] of [[{ email: "" }, /valid email/], [{ email: "forum" }, /valid email/], [{ password: "short" }, /at least 8/], [{ password: "12345678" }, /easy to guess/], [{ password: "Password123" }, /easy to guess/], [{ password: "villagehealthforum" }, /organisation's name/], [{ name: "a@b.org" }, /organisation's name/]]) {
    const no = await (await start(t)).client()("POST", "/api/join", { ...forum, ...wrong });
    assert.equal(no.status, 400); assert.match(no.json.message, words);
  }
  const joined = await call("POST", "/api/join", forum);
  assert.equal(joined.status, 200); assert.doesNotMatch(joined.text, /river stones/);
  assert.match(joined.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await call("POST", "/api/campaigns", CAMPAIGN)).status, 200);
  assert.equal((await call("POST", "/api/join", { ...forum, name: "village health FORUM", email: "other@example.org" })).status, 409);
  assert.equal((await call("POST", "/api/join", { ...forum, name: "Another", email: "FORUM@example.org" })).status, 409);
  assert.equal((await call("POST", "/api/join", { ...forum, name: "hcm", email: "h@example.org" })).status, 409);
});

test("import previews first, saves good rows, and is safe to repeat", async (t) => {
  const { signedIn, store } = await start(t);
  const call = await signedIn("Child Health Trust");
  const csv = "reference,name,category,districts,start_date,end_date\nR1,Round one,Polio,Sagara,2027-04-01,2027-04-03\nR2,Broken,Polio,Atlantis,2027-04-01,2027-04-03\n";
  const before = store.campaigns().length;
  assert.deepEqual((({ total, valid }) => ({ total, valid }))((await call("POST", "/api/import", { csv })).json), { total: 2, valid: 1 });
  assert.equal(store.campaigns().length, before);
  assert.equal((await call("POST", "/api/import", { csv, save: true })).json.created, 1);
  assert.equal((await call("POST", "/api/import", { csv, save: true })).json.unchanged, 1);
  assert.equal(store.campaigns().length, before + 1);
});

test("a planner sees overlaps and clear dates before saving", async (t) => {
  const call = (await start(t)).client();
  const { overlaps, suggestion } = (await call("POST", "/api/check", { districts: ["DEMO_ASHWATI"], category: "Polio", start: "2027-01-22", end: "2027-01-24" })).json;
  assert.ok(overlaps.length >= 1);
  const again = (await call("POST", "/api/check", { districts: ["DEMO_ASHWATI"], category: "Polio", ...suggestion })).json;
  assert.equal(again.overlaps.length, 0);
});

test("only the two organisations or a coordinator decide an overlap; a date change stays open until the dates change", async (t) => {
  const { client, signedIn, store } = await start(t);
  const { campaigns } = (await client()("GET", "/api/campaigns")).json;
  const trustId = campaigns.find((x) => x.org === "Child Health Trust").orgId;
  const owner = (id) => campaigns.find((x) => x.id === id).orgId;
  const clash = (await client()("GET", "/api/overlaps")).json.overlaps.find((o) => o.type === "clash" && ![owner(o.a), owner(o.b)].includes(trustId));
  const body = { key: clash.key, decision: "clash", note: "Dates will move" };
  assert.equal((await (await signedIn("Child Health Trust"))("POST", "/api/overlaps/decision", body)).status, 403);
  assert.equal((await (await signedIn("State Coordination Cell"))("POST", "/api/overlaps/decision", body)).status, 200);
  const acted = async () => (await client()("GET", "/api/metrics")).json.overlapsActedBeforeStart;
  const state = async () => (({ open, waiting, settled }) => ({ open, waiting, settled }))((await client()("GET", "/api/overlaps")).json.overlaps.find((o) => o.key === clash.key));
  assert.deepEqual(await state(), { open: false, waiting: true, settled: false });
  assert.equal(await acted(), 0); // nobody has moved yet
  store.run("UPDATE campaigns SET start = '2027-11-01', end = '2027-11-02' WHERE id = ?", clash.b);
  assert.ok(!(await client()("GET", "/api/overlaps")).json.overlaps.some((o) => o.key === clash.key));
  assert.equal(await acted(), 1);
});

test("an old \"run together\" from one side is still open, because the other side never agreed", async (t) => {
  const { client, store } = await start(t);
  const overlaps = async () => (await client()("GET", "/api/overlaps")).json.overlaps;
  await client()("GET", "/api/metrics");
  const { key } = (await overlaps()).find((o) => o.type === "combine" && o.open);
  store.run("UPDATE overlaps SET decision = 'combine', decided_by = 'Child Health Trust', decided_at = ? WHERE key = ?", NOW, key);
  const now = (await overlaps()).find((o) => o.key === key);
  assert.deepEqual([now.open, now.settled, now.decision, now.decidedBy], [true, false, "combine", "Child Health Trust"]);
  assert.equal((await client()("GET", "/api/metrics")).json.overlapsActedBeforeStart, 0);
});

test("moving a campaign away from an overlap counts as acting on it; moving back does not", async (t) => {
  const { signedIn } = await start(t);
  const call = await signedIn("Child Health Trust");
  const acted = async () => (await call("GET", "/api/metrics")).json.overlapsActedBeforeStart;
  const clashing = { ...CAMPAIGN, districts: ["DEMO_ASHWATI"], start: "2027-01-22", end: "2027-01-24" };
  const { id } = (await call("POST", "/api/campaigns", clashing)).json;
  assert.equal(await acted(), 0);
  await call("PUT", `/api/campaigns/${id}`, { ...clashing, start: "2027-06-01", end: "2027-06-03" });
  assert.ok((await acted()) >= 1);
  await call("PUT", `/api/campaigns/${id}`, clashing);
  assert.equal(await acted(), 0);
});

test("a district officer without a login gets an alert once, after confirming, and can stop it", async (t) => {
  const { client, inbox, notifier } = await start(t);
  const call = client();
  assert.equal((await call("POST", "/api/subscriptions", { email: "officer@example.org", district: "DEMO_CHANDRA" })).status, 200);
  assert.equal(inbox.length, 1);
  assert.equal(await notifier.run(), 0); // not confirmed yet
  const path = /http:\/\/localhost(\/subscription\?token=\S+)/.exec(inbox[0].text)[1];
  assert.match((await call("GET", path)).text, /Send me alerts/);
  assert.equal(await notifier.run(), 0); // opening the link alone changes nothing
  const button = async () => /action="([^"]+)"/.exec((await call("GET", path)).text)[1].replaceAll("&amp;", "&");
  const confirm = await button();
  await call("POST", confirm);
  assert.match((await call("POST", confirm)).text, /Alerts are on/); // a refresh does not unsubscribe
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(inbox.length, 2);
  assert.match(inbox[1].subject, /Chandrapuri: \d+ campaign overlap/);
  assert.match(inbox[1].icalEvent.content, /BEGIN:VCALENDAR/);
  assert.equal(await notifier.run(), 0); // nothing new
  assert.match((await call("POST", await button())).text, /Alerts stopped/);
});

test("a failed email is tried again", async (t) => {
  const { store } = await start(t, { mail: false });
  store.run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES ('s','o@example.org','DEMO_CHANDRA','tok',1)");
  let fail = true;
  const n = createNotifier({ store, from: "x@example.org", publicUrl: "http://localhost", windowDays: 7, today: () => TODAY, mailer: { sendMail: async () => { if (fail) throw new Error("down"); } } });
  assert.equal(await n.run(), 0);
  fail = false;
  assert.deepEqual(await Promise.all([n.run(), n.run()]), [1, 0]); // two runs at once send it once
});

test("the feed works without a login and carries the clash into the officer's calendar", async (t) => {
  const { client } = await start(t);
  const feed = await client()("GET", "/calendar.ics?district=DEMO_CHANDRA");
  assert.match(feed.headers.get("content-type"), /text\/calendar/);
  assert.match(feed.text, /SUMMARY:Clash: /);
  assert.equal((await client()("GET", "/calendar.ics?district=nope")).status, 404);
  assert.equal((await client()("GET", "/api/metrics")).json.icsDownloads, 1);
});

test("requests another site could forge are refused", async (t) => {
  const { signedIn } = await start(t);
  const call = await signedIn("Child Health Trust");
  assert.equal((await call("POST", "/api/campaigns", CAMPAIGN, { "content-type": "text/plain" })).status, 415);
  assert.equal((await call("POST", "/api/campaigns", { ...CAMPAIGN, source: "HCM" })).status, 400);
});

test("adding a campaign never replaces another one", async (t) => {
  const { signedIn, store } = await start(t);
  const call = await signedIn("Child Health Trust");
  const before = store.campaigns().length;
  await call("POST", "/api/campaigns", CAMPAIGN);
  await call("POST", "/api/campaigns", { ...CAMPAIGN, districts: ["DEMO_ASHWATI"] });
  assert.equal(store.campaigns().length, before + 2);
  await call("POST", "/api/campaigns", { ...CAMPAIGN, reference: "R9" });
  assert.equal((await call("POST", "/api/campaigns", { ...CAMPAIGN, reference: "R9" })).status, 409);
  const head = "name,category,districts,start_date,end_date\n";
  const twoPlaces = (await call("POST", "/api/import", { save: true, csv: `${head}P,Polio,Ashwati,2027-05-01,2027-05-02\nP,Polio,Sagara,2027-05-01,2027-05-02\nP,Polio,Sagara,2027-05-01,2027-05-03\n` })).json;
  assert.equal(twoPlaces.created, 2);
  assert.match(twoPlaces.errors[0].errors[0], /Same campaign as line 3/);
});

test("a dismissed overlap comes back when the dates change", async (t) => {
  const { signedIn } = await start(t);
  const call = await signedIn("Child Health Trust");
  const near = { ...CAMPAIGN, districts: ["DEMO_ASHWATI"], start: "2027-02-01", end: "2027-02-02" };
  const { id } = (await call("POST", "/api/campaigns", near)).json;
  const mine = async () => (await call("GET", "/api/overlaps")).json.overlaps.find((o) => [o.a, o.b].includes(id) && o.type === "clash");
  const { key } = await mine();
  await call("POST", "/api/overlaps/decision", { key, decision: "dismissed" });
  assert.equal((await mine()).decision, "dismissed");
  await call("PUT", `/api/campaigns/${id}`, { ...near, start: "2027-01-23", end: "2027-01-24" });
  assert.equal((await call("GET", "/api/overlaps")).json.overlaps.find((o) => o.key === key).decision, null);
});

test("an empty HCM answer is an error, not an empty calendar; one bad record does not stop the rest", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  await assert.rejects(fetchHcm({ baseUrl: "http://hcm.test", tenantId: "t", username: "u", password: "p", hierarchyType: "ADMIN", districtLevel: "LGA" }), /no districts/);
  const store = openStore(":memory:");
  const good = { campaignNumber: "A", campaignName: "A", startDate: Date.UTC(2027, 0, 1), endDate: Date.UTC(2027, 0, 2) };
  const counts = applyHcm(store, { districts, campaigns: [good, { ...good, campaignNumber: "B", campaignName: null }] }, { timeZone: "UTC", districtLevel: "LGA" });
  assert.deepEqual([counts.created, counts.skipped], [1, 1]);
});

test("nobody can join as HCM, even before the first sync", () => {
  const store = openStore(":memory:");
  assert.throws(() => store.createOrg("hcm"), /UNIQUE/);
  assert.equal(store.signIn("HCM", ""), null);
});

test("impossible years, very long campaigns and shared district names are refused", () => {
  const two = [{ code: "A1", name: "Bilaspur", state: "North" }, { code: "B1", name: "Bilaspur", state: "South" }];
  const row = (district, from, to) => readCampaignCsv(`name,category,districts,start_date,end_date\nX,Polio,${district},${from},${to}\n`, districtFinder(two)).rows[0];
  assert.match(row("Bilaspur", "2027-01-01", "2027-01-02").errors[0], /More than one district/);
  assert.deepEqual(row("Bilaspur (South)", "2027-01-01", "2027-01-02").value.districts, ["B1"]);
  assert.deepEqual(row("A1", "2027-01-01", "2027-01-02").value.districts, ["A1"]);
  for (const [from, to] of [["0026-01-10", "2026-01-12"], ["2027-01-01", "9999-12-31"], ["2027-01-01", "2032-01-01"]]) assert.ok(row("A1", from, to).errors);
  assert.doesNotMatch(buildIcs({ title: "T", campaigns: [c("a", "2027-01-22", "2027-01-26", "Polio", ["D1"], { name: "A\rATTENDEE:x" })], overlaps: [], districtName: String }), /\rATTENDEE/);
});

test("a full calendar stays quick", async (t) => {
  const { signedIn, client } = await start(t);
  const csv = (n) => `reference,name,category,districts,start_date,end_date\n${Array.from({ length: 200 }, (_, i) => `${n}-${i},Round ${i},Polio,Ashwati,2027-04-01,2027-04-03`).join("\n")}\n`;
  const call = await signedIn("Child Health Trust");
  const begun = performance.now();
  assert.equal((await call("POST", "/api/import", { csv: csv("a"), save: true })).json.created, 200);
  assert.equal((await call("POST", "/api/import", { csv: csv("b"), save: true })).status, 400); // over the limit: nothing is kept
  await client()("POST", "/api/check", { districts: ["DEMO_ASHWATI"], category: "Polio", start: "2027-04-01", end: "2027-04-02" });
  const ms = performance.now() - begun;
  assert.ok(ms < 5000, `took ${Math.round(ms)} ms`);
});

test("an organisation is told about overlaps and about decisions by others, once it confirms its contact", async (t) => {
  const { signedIn, client, inbox, notifier } = await start(t);
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  assert.equal((await client()("POST", "/api/contact", { email: "a@example.org" })).status, 401);
  const confirm = async (call, email) => {
    assert.equal((await call("POST", "/api/contact", { email, shared: true })).status, 200);
    const path = /http:\/\/localhost(\/subscription\?token=\S+)/.exec(inbox.findLast((m) => m.to === email).text)[1];
    await call("POST", `${path}&action=confirm`);
    await settle();
  };
  const mailTo = (email) => inbox.filter((m) => m.to === email && !/^Confirm/.test(m.subject));
  await trust("POST", "/api/campaigns", CAMPAIGN);
  await confirm(trust, "trust@example.org"); await confirm(network, "network@example.org");
  const before = mailTo("trust@example.org").length;
  const { id } = (await network("POST", "/api/campaigns", { ...CAMPAIGN, category: "Bednet distribution", start: "2027-03-02", end: "2027-03-03" })).json;
  await settle();
  const alert = mailTo("trust@example.org").at(-1);
  assert.equal(mailTo("trust@example.org").length, before + 1);
  assert.match(alert.text, /Your New round .* and New round \(Malaria Relief Network/);
  assert.match(alert.text, /Contact Malaria Relief Network: network@example.org/);
  const key = (await trust("GET", "/api/overlaps")).json.overlaps.find((o) => [o.a, o.b].includes(id)).key;
  const seen = mailTo("trust@example.org").length;
  await network("POST", "/api/overlaps/decision", { key, decision: "dismissed", note: "Different villages" });
  await settle();
  assert.equal(mailTo("trust@example.org").length, seen + 1);
  assert.match(mailTo("trust@example.org").at(-1).text, /Malaria Relief Network decided: no problem. Note: Different villages/);
  assert.doesNotMatch(mailTo("network@example.org").at(-1).text, /Different villages/); // not told about its own decision
  assert.equal(await notifier.run(), 0);
  assert.equal((await trust("GET", "/api/bootstrap")).json.org.contact.email, "trust@example.org");
  assert.doesNotMatch((await client()("GET", "/api/overlaps")).text + (await client()("GET", "/api/campaigns")).text + (await client()("GET", "/api/bootstrap")).text, /@example.org/);
  await trust("POST", "/api/contact", { email: "" });
  assert.equal((await trust("GET", "/api/bootstrap")).json.org.contact, null);
});

test("a district officer hears when a campaign they were told about moves or is cancelled", async (t) => {
  const { signedIn, client, inbox, notifier } = await start(t);
  const trust = await signedIn("Child Health Trust");
  const soon = { ...CAMPAIGN, name: "Deworming day", category: "Deworming", start: "2026-12-28", end: "2026-12-29" };
  const { id } = (await trust("POST", "/api/campaigns", soon)).json;
  const officer = client();
  await officer("POST", "/api/subscriptions", { email: "officer@example.org", district: "DEMO_SAGARA" });
  const path = /http:\/\/localhost(\/subscription\?token=\S+)/.exec(inbox.at(-1).text)[1];
  await officer("POST", `${path}&action=confirm`);
  await notifier.run();
  assert.match(inbox.at(-1).text, /Deworming day/);
  await trust("PUT", `/api/campaigns/${id}`, { ...soon, start: "2027-01-04", end: "2027-01-05" });
  await notifier.run();
  assert.match(inbox.at(-1).subject, /Deworming day .* moved. New dates: 4 Jan 2027 to 5 Jan 2027. Before: 28 Dec 2026 to 29 Dec 2026/);
  const count = inbox.length;
  assert.equal(await notifier.run(), 0);
  await trust("PUT", `/api/campaigns/${id}`, { ...soon, start: "2027-01-04", end: "2027-01-05", status: "cancelled" });
  await notifier.run();
  assert.equal(inbox.length, count + 1);
  assert.match(inbox.at(-1).text, /Deworming day .* is cancelled/);
  assert.equal(await notifier.run(), 0);
});

test("a coordinator gets undecided overlaps once a week, and a partner is asked about old plans", async (t) => {
  const { signedIn, store, inbox, notifier } = await start(t);
  const follow = async (name, email) => {
    const call = await signedIn(name);
    await call("POST", "/api/contact", { email });
    await call("POST", `${/http:\/\/localhost(\/subscription\?token=\S+)/.exec(inbox.at(-1).text)[1]}&action=confirm`);
    await notifier.run();
    return call;
  };
  await follow("State Coordination Cell", "coordinator@example.org");
  assert.match(inbox.at(-1).subject, /This week: \d+ campaign overlaps? still open/);
  assert.equal(await notifier.run(), 0);
  const alliance = await follow("Immunisation Alliance", "alliance@example.org");
  store.run("UPDATE campaigns SET updated = ? WHERE name = 'HPV school campaign'", Date.parse("2026-11-01"));
  await notifier.run();
  assert.match(inbox.at(-1).text, /STILL CORRECT\?\n- HPV school campaign/);
  const { id } = store.campaigns().find((x) => x.name === "HPV school campaign");
  assert.equal((await (await signedIn("Child Health Trust"))("POST", `/api/campaigns/${id}/confirm`, {})).status, 403);
  assert.equal((await alliance("POST", `/api/campaigns/${id}/confirm`, {})).status, 200);
  assert.equal(await notifier.run(), 0);
});

test("test campaigns can be hidden, and one missing read does not cancel a campaign", () => {
  const store = openStore(":memory:");
  const make = (n) => ({ campaignNumber: n, campaignName: n, startDate: Date.UTC(2027, 0, 1), endDate: Date.UTC(2027, 0, 2) });
  const read = (names, extra = {}) => applyHcm(store, { districts, campaigns: names.map(make) }, { timeZone: "UTC", districtLevel: "LGA", ...extra });
  const missing = new Set();
  read(["Nets", "zz-test-1"], { missing });
  assert.equal(read(["Nets", "zz-test-1"], { missing, exclude: /test/i }).hidden, 1);
  assert.deepEqual(store.campaigns().map((x) => x.name), ["Nets"]);
  read(["Polio"], { missing });
  assert.equal(store.campaigns().find((x) => x.name === "Nets").status, "planned");
  read(["Polio"], { missing });
  assert.equal(store.campaigns().find((x) => x.name === "Nets").status, "cancelled");
});

test("hiding an HCM campaign removes its overlaps, so they do not count as acted on", () => {
  const store = openStore(":memory:");
  const make = (n) => ({ campaignNumber: n, campaignName: n, projectType: "Bednet", startDate: Date.UTC(2027, 0, 1), endDate: Date.UTC(2027, 0, 2), boundaries: [{ code: "D1", type: "LGA" }] });
  const read = (exclude) => { applyHcm(store, { districts, campaigns: ["A", "B", "zz-test"].map(make) }, { timeZone: "UTC", districtLevel: "LGA", exclude }); store.overlaps(7); };
  read(null);
  assert.equal(store.all("SELECT * FROM overlaps").length, 3);
  read(/test/);
  assert.deepEqual(store.all("SELECT resolved_at FROM overlaps").map((r) => r.resolved_at), [null]); // only A with B is left, undecided
});

test("an AI assistant can ask what is coming and check dates, and gets clear errors", async (t) => {
  const { base, store, signedIn } = await start(t);
  const child = spawn(process.execPath, [new URL("../mcp.js", import.meta.url).pathname], { env: { ...process.env, CALENDAR_URL: base } });
  t.after(() => child.kill());
  let id = 0, buffer = "";
  const waiting = new Map();
  child.stdout.on("data", (d) => { buffer += d; const lines = buffer.split("\n"); buffer = lines.pop(); lines.map((l) => JSON.parse(l)).forEach((m) => waiting.get(m.id)(m)); });
  const ask = (method, params) => new Promise((resolve) => { waiting.set(++id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  const use = async (name, args) => (await ask("tools/call", { name, arguments: args })).result;
  assert.equal((await ask("initialize", {})).result.serverInfo.name, "campaign-calendar");
  const listing = (await ask("tools/list")).result.tools, step = listing.find((x) => x.name === "run_plan").inputSchema.properties.steps.items.properties;
  assert.equal(listing.length, 7);
  // mcp.js is one file on its own, so its list of steps must be kept the same as the engine's
  assert.deepEqual([step.check.enum.toSorted(), step.measure.enum, step.for_each.enum], [CHECKS.filter((x) => x !== "campaign").sort(), MEASURES, GROUPS]);
  assert.deepEqual(Object.keys(step).sort(), Object.keys(STEP_FIELDS).filter((x) => x !== "item").sort());
  const coming = JSON.parse((await use("whats_coming", { district: "ashwati" })).content[0].text);
  assert.ok(coming.campaigns.some((x) => x.source === "HCM") && coming.overlaps.length);
  const checked = JSON.parse((await use("check_dates", { district: "Ashwati", category: "Polio", start: "2027-01-22", end: "2027-01-24" })).content[0].text);
  assert.ok(checked.overlaps.length && checked.suggestion.start);
  assert.match((await use("whats_coming", { district: "Atlantis" })).content[0].text, /Known districts: Ashwati/);
  const tool = async (name, args) => JSON.parse((await use(name, args)).content[0].text);
  const { free } = await tool("find_free_dates", { district: "Ashwati", days: 3, from: "2027-01-20" });
  assert.ok(free.start >= "2027-01-20" && new Date(free.end) - new Date(free.start) === 2 * 86400000);
  assert.deepEqual((await tool("check_dates", { district: "Ashwati", category: "Polio", ...free })).overlaps, []); // both tools agree
  for (const wrong of [{ days: 0 }, { days: 2.5 }, { from: "2027-02-30" }, { from: "soon" }]) assert.ok((await use("find_free_dates", { district: "Ashwati", ...wrong })).isError);
  assert.ok((await use("list_open_clashes", { district: "Atlantis" })).isError);
  const planned = await tool("run_plan", { steps: [{ check: "count", measure: "campaigns", for_each: "district", order: "most", take: 1 }, { check: "coming", use: [1] }] });
  assert.match(planned.steps[0].text, /the most/);
  assert.ok(planned.answers[0].found[0].campaigns[0].name);
  assert.match((await use("run_plan", { steps: [{ check: "coming", district: ["Atlantis"] }] })).content[0].text, /“Atlantis” is not a district/);
  const before = await tool("list_open_clashes", {}), here = await tool("list_open_clashes", { district: "Ashwati" });
  assert.ok(before.count > 0 && here.count <= before.count && here.clashes.every((x) => x.districts.includes("Ashwati") && x.campaigns.length === 2));
  const cell = await signedIn("State Coordination Cell"), clash = store.overlaps(7).find((o) => o.type === "clash" && o.end >= TODAY);
  const decide = async (decision) => { assert.equal((await cell("POST", "/api/overlaps/decision", { key: clash.key, decision })).status, 200); return tool("list_open_clashes", {}); };
  const moving = await decide("clash");
  assert.deepEqual([moving.count, moving.clashes.filter((x) => /date change was agreed/.test(x.state)).length], [before.count, 1]); // open until the dates move
  assert.equal((await decide("dismissed")).count, before.count - 1);
  assert.ok(!JSON.stringify(await tool("list_open_clashes", {})).includes(store.workers()[0].name));
  // An open alert is part of every answer about the district. The message stays with signed-in organisations
  assert.deepEqual((await tool("emergency_alerts", {})).alerts, []);
  assert.equal((await cell("POST", "/api/emergencies", { kind: "outbreak", title: "Suspected cholera", message: "Private words", districts: ["DEMO_ASHWATI"] })).status, 200);
  const alarm = await tool("emergency_alerts", { district: "Ashwati" });
  assert.deepEqual([alarm.alerts[0].title, alarm.alerts[0].districts], ["Suspected cholera", ["Ashwati"]]);
  assert.match((await tool("find_free_dates", { district: "Ashwati" })).answer, /^Emergency alert: Suspected cholera in Ashwati/);
  assert.match((await tool("check_dates", { district: "Ashwati", category: "Polio", start: "2027-01-22", end: "2027-01-24" })).warning, /Suspected cholera/);
  assert.equal((await tool("whats_coming", { district: "Ashwati" })).emergencies.length, 1);
  assert.doesNotMatch(JSON.stringify([alarm, await tool("run_plan", { steps: [{ check: "emergencies" }] })]), /Private words/);
  assert.match((await tool("run_plan", { steps: [{ check: "missed" }] })).answers[0].text, /^Sign in/);
  assert.equal((await ask("nope")).error.code, -32601);
});

test("a cancelled campaign never takes a calendar row from a live one", async () => {
  const { layoutWeek } = await import("../public/layout.js");
  const week = ["2027-01-18", "2027-01-19", "2027-01-20", "2027-01-21", "2027-01-22", "2027-01-23", "2027-01-24"];
  const campaign = (id, status) => ({ id, status, start: "2027-01-18", end: "2027-01-24" });
  const { bars, hidden } = layoutWeek([campaign("a", "cancelled"), campaign("b", "confirmed"), campaign("c", "planned")], week, 2);
  assert.deepEqual(bars.map((b) => b.campaign.id), ["b", "c"]);
  assert.equal(hidden[0], 1);
  // One that needs attention takes the first row, and a gap beside it is used
  const urgent = { id: "u", status: "planned", start: "2027-01-22", end: "2027-01-24" }, early = { id: "e", status: "planned", start: "2027-01-18", end: "2027-01-19" };
  const placed = layoutWeek([campaign("a", "confirmed"), early, urgent], week, 1, (x) => x.id === "u");
  assert.deepEqual([placed.bars.map((b) => [b.campaign.id, b.lane]), placed.hidden], [[["u", 0], ["e", 0]], [1, 1, 1, 1, 1, 1, 1]]);
  // One that goes on from the week above keeps its row, even when another would now come first
  const long = { id: "z", status: "planned", start: "2027-01-10", end: "2027-01-24" }, fresh = campaign("n", "planned");
  const next = (row) => layoutWeek([fresh, long], week, 4, (x) => x.id === "n", new Map([["z", row]])).bars.map((b) => [b.campaign.id, b.lane]).sort();
  assert.deepEqual(next(1), [["n", 0], ["z", 1]]);
  assert.deepEqual(next(0), [["n", 1], ["z", 0]]);
  // A row further down than this week needs is not kept, so no gap is left
  assert.deepEqual(next(3), [["n", 0], ["z", 1]]);
});

/** A partner campaign and an HCM one that meet in Sagara and Ashwati, with an HCM read that can move the second. */
const jointSetup = async (t, extra = {}) => {
  const app = await start(t);
  const trust = await app.signedIn("Child Health Trust"), cell = await app.signedIn("State Coordination Cell"), network = await app.signedIn("Malaria Relief Network");
  const both = ["DEMO_ASHWATI", "DEMO_SAGARA"];
  const partner = { ...CAMPAIGN, name: "Vitamin A round", category: "Vitamin A", districts: both, start: "2027-05-23", end: "2027-05-26" };
  const { id } = (await trust("POST", "/api/campaigns", { ...partner, ...extra })).json;
  const hcmOrg = app.store.systemOrg("HCM");
  const fromHcmRead = (changes = {}) => app.store.saveCampaign(hcmOrg.id, { reference: "CMP-J", name: "Bednet", category: "Bednet distribution", start: "2027-05-22", end: "2027-05-26", status: "confirmed", source: "HCM", districts: both, ...changes }).id;
  const hcmId = fromHcmRead();
  const key = [id, hcmId].sort().join("|");
  const plan = { key, districts: ["DEMO_SAGARA"], shared: ["visit"], start: "2027-05-23", end: "2027-05-26", lead: hcmOrg.id, replyBy: "2027-01-10", note: "Share posts" };
  const round = async (call = trust) => (await call("GET", "/api/rounds")).json.rounds.at(-1);
  const overlap = async () => (await trust("GET", "/api/overlaps")).json.overlaps.find((o) => o.key === key);
  const follow = async (call, path, body) => {
    await call("POST", path, body);
    await call("POST", `${/http:\/\/localhost(\/subscription\?token=\S+)/.exec(app.inbox.findLast((m) => m.to === body.email).text)[1]}&action=confirm`);
    await app.notifier.run();
  };
  const mail = (to) => app.inbox.filter((m) => m.to === to).at(-1);
  return { ...app, trust, cell, network, partner, id, hcmId, hcmOrg, fromHcmRead, key, plan, round, overlap, follow, mail };
};

test("a joint round needs both sides, settles only its own districts, and never changes a campaign", async (t) => {
  const { trust, cell, network, client, plan, round, overlap, store, id, hcmId } = await jointSetup(t);
  const before = JSON.stringify(store.campaigns());
  assert.equal((await client()("POST", "/api/rounds", plan)).status, 401);
  assert.equal((await network("POST", "/api/rounds", plan)).status, 403);
  for (const wrong of [{ districts: [] }, { districts: ["DEMO_MALNAD"] }, { shared: [] }, { lead: "nobody" }, { end: "2027-05-01" }, { replyBy: "2026-01-01" }]) assert.equal((await trust("POST", "/api/rounds", { ...plan, ...wrong })).status, 400, JSON.stringify(wrong));
  assert.equal((await trust("POST", "/api/rounds", plan)).json.status, "proposed");
  assert.deepEqual((({ joint, talking, settled }) => ({ joint, talking, settled }))(await overlap()), { joint: [], talking: ["DEMO_SAGARA"], settled: false });
  assert.equal((await trust("POST", "/api/rounds", plan)).status, 409); // one at a time in a district
  const { id: roundId } = await round();
  assert.equal((await network("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" })).status, 403);
  await trust("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  assert.equal((await round()).status, "proposed"); // one side cannot answer for the other
  assert.equal((await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" })).json.status, "agreed");
  const o = await overlap();
  assert.deepEqual([o.joint, o.settled, o.open], [["DEMO_SAGARA"], false, true]); // Ashwati still needs an answer
  assert.equal((await trust("GET", "/api/metrics")).json.jointRounds, 1);
  assert.equal(JSON.stringify(store.campaigns()), before);
  const feed = (await client()("GET", "/calendar.ics?district=DEMO_SAGARA")).text.replace(/\r\n /g, "");
  assert.match(feed, /Joint round in Sagara with Bednet \(HCM\)/);
  assert.doesNotMatch(feed, new RegExp(`overlap-${[id, hcmId].sort().join("-")}`));
});

test("when HCM moves a campaign in a joint round, only our copy changes and the partner is asked again", async (t) => {
  const { trust, cell, plan, round, fromHcmRead, partner, id, hcmId, store, follow, notifier, mail } = await jointSetup(t);
  await follow(trust, "/api/contact", { email: "trust@example.org" });
  await trust("POST", "/api/rounds", plan);
  await cell("POST", `/api/rounds/${(await round()).id}/answer`, { answer: "yes" });
  await notifier.run();
  assert.match(mail("trust@example.org").text, /Agreed: .*Bednet \(HCM\)/s);

  assert.equal(fromHcmRead({ name: "Bednet 2027" }), hcmId); // the same campaign, so the round still points to it
  assert.equal((await round()).status, "agreed");
  fromHcmRead({ name: "Bednet 2027", start: "2027-06-01", end: "2027-06-05" });
  let r = await round();
  assert.equal(r.status, "review");
  assert.match(r.changes.join(), /Bednet 2027 moved\. New dates: 1 Jun 2027 to 5 Jun 2027\. Before: 22 May 2027 to 26 May 2027/);
  assert.deepEqual(r.members.filter((m) => m.look).map((m) => m.campaign), [id]);
  assert.equal(store.campaigns().find((x) => x.id === id).start, partner.start);
  await notifier.run();
  assert.match(mail("trust@example.org").subject, /needs another look/);
  const sent = await notifier.run();
  assert.equal(sent, 0);

  fromHcmRead({ start: "2027-05-20", end: "2027-05-30" }); // covers the agreed dates again: it clears by itself
  assert.equal((await round()).status, "agreed");
  fromHcmRead({ start: "2027-06-01", end: "2027-06-05" });
  assert.equal((await round()).status, "review");
  await trust("PUT", `/api/campaigns/${id}`, { ...partner, start: "2027-06-01", end: "2027-06-05" }); // the partner follows
  r = await round();
  assert.deepEqual([r.status, r.start, r.end], ["agreed", "2027-06-01", "2027-06-05"]);
});

test("accepting a change settles it; a district that is dropped or a cancelled campaign ends the plan", async (t) => {
  const { trust, cell, plan, round, fromHcmRead, overlap, follow, notifier, mail } = await jointSetup(t);
  await follow(trust, "/api/contact", { email: "trust@example.org" });
  await trust("POST", "/api/rounds", plan);
  const { id: roundId } = await round();
  await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  fromHcmRead({ start: "2027-05-28", end: "2027-05-30" });
  assert.equal((await trust("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" })).json.status, "agreed");
  fromHcmRead({ districts: ["DEMO_ASHWATI"] });
  assert.match((await round()).changes.join(), /no longer covers Sagara/);
  assert.equal((await trust("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" })).status, 409);
  fromHcmRead({ status: "cancelled" });
  assert.equal((await round()).status, "ended");
  await notifier.run();
  assert.match(mail("trust@example.org").text, /Bednet \(HCM\).* is cancelled\. The joint round is over\. Your campaign carries on/);
  fromHcmRead();
  assert.equal((await trust("POST", `/api/rounds/${roundId}/answer`, { answer: "no" })).status, 400); // a reason is needed
  await trust("POST", `/api/rounds/${roundId}/answer`, { answer: "no", reason: "No vaccines yet" });
  assert.equal((await round()).status, "ended");
  assert.equal((await overlap()).open, true);
});

test("a refusal says what really happened, and no one walks away once the round is running", async (t) => {
  const { trust, cell, plan, round, fromHcmRead, follow, notifier, mail, store } = await jointSetup(t);
  await follow(cell, "/api/contact", { email: "cell@example.org" });
  const last = async () => (await round()).members.map((m) => m.how).filter(Boolean);
  const answer = async (call, body) => call("POST", `/api/rounds/${(await round()).id}/answer`, body);
  await trust("POST", "/api/rounds", plan);
  await answer(trust, { answer: "no", reason: "Wrong district" });
  assert.deepEqual(await last(), ["withdrew"]);
  await notifier.run();
  assert.match(mail("cell@example.org").text, /Child Health Trust withdrew its proposal for a joint round in Sagara .*Wrong district/);
  await trust("POST", "/api/rounds", plan);
  await answer(cell, { answer: "no", reason: "No nets" });
  assert.deepEqual(await last(), ["declined"]);
  await trust("POST", "/api/rounds", plan);
  await answer(cell, { answer: "yes" });
  await answer(cell, { answer: "no", reason: "Nets are late" });
  assert.deepEqual(await last(), ["left"]);

  await trust("POST", "/api/rounds", plan);
  await answer(cell, { answer: "yes" });
  store.run("UPDATE rounds SET start = ? WHERE id = ?", TODAY, (await round()).id); // the joint dates begin today
  fromHcmRead({ start: TODAY }); // HCM still covers every agreed day, so nobody is asked again
  assert.equal((await round()).started, true);
  assert.equal((await answer(cell, { answer: "no", reason: "Changed our mind" })).status, 409);
  fromHcmRead({ start: "2027-05-28", end: "2027-05-30" });
  assert.equal((await round()).status, "review");
  assert.equal((await answer(trust, { answer: "no", reason: "The new dates do not work" })).status, 200); // may refuse a change
});

test("a third campaign can join; the first two stay agreed while it decides", async (t) => {
  const { trust, cell, network, plan, round, partner } = await jointSetup(t);
  await trust("POST", "/api/rounds", plan);
  const { id: roundId } = await round();
  await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  const third = (await network("POST", "/api/campaigns", { ...partner, name: "Net top-up", category: "Deworming" })).json.id;
  assert.equal((await network("POST", `/api/rounds/${roundId}/invite`, { campaign: third })).status, 403);
  assert.equal((await trust("POST", `/api/rounds/${roundId}/invite`, { campaign: third })).json.status, "agreed");
  assert.equal((await network("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" })).json.status, "agreed");
  await network("PUT", `/api/campaigns/${third}`, { ...partner, name: "Net top-up", category: "Deworming", start: "2027-05-10", end: "2027-05-11" });
  const r = await round();
  assert.equal(r.status, "review");
  assert.equal(r.members.filter((m) => m.look).length, 2); // both others relied on the third's dates
  await network("POST", `/api/rounds/${roundId}/answer`, { answer: "no", reason: "Too far apart" });
  assert.equal((await round()).status, "agreed");
});

test("a district follower hears about an agreed joint round, and if it ends", async (t) => {
  const { trust, cell, client, plan, round, follow, notifier, mail, inbox } = await jointSetup(t);
  await follow(client(), "/api/subscriptions", { email: "officer@example.org", district: "DEMO_SAGARA" });
  await follow(cell, "/api/contact", { email: "cell@example.org" });
  await trust("POST", "/api/rounds", plan);
  await notifier.run();
  assert.match(mail("cell@example.org").text, /Please reply by 10 Jan 2027: .*Vitamin A round/); // answers for HCM
  const { id: roundId } = await round();
  await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  await notifier.run();
  assert.match(mail("officer@example.org").text, /JOINT ROUNDS IN SAGARA\n- .*will work together/);
  await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "no", reason: "Nets are late" });
  await notifier.run();
  assert.match(mail("officer@example.org").text, /No longer a joint round/);
  const count = inbox.length;
  assert.equal(await notifier.run(), 0);
  assert.equal(inbox.length, count);
});

test("a microplan link is https only, survives an older file, and is shown only to the people who need it", async (t) => {
  const microplan = "https://files.example.org/plan";
  const { trust, cell, network, client, plan, round, partner, id } = await jointSetup(t, { microplan });
  const seenBy = async (call) => (await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === id).microplan;
  assert.deepEqual([await seenBy(trust), await seenBy(cell), await seenBy(network), await seenBy(client())], [microplan, microplan, undefined, undefined]);
  for (const bad of ["http://files.example.org", "javascript:alert(1)", "https://user:pass@files.example.org", "plan.xlsx"]) assert.equal((await trust("PUT", `/api/campaigns/${id}`, { ...partner, microplan: bad })).status, 400, bad);
  await trust("PUT", `/api/campaigns/${id}`, { ...partner, name: "Renamed" }); // sent without the field
  assert.equal(await seenBy(trust), microplan);
  const csv = (header, value) => `reference,name,category,districts,start_date,end_date${header}\nR9,Polio nine,Polio,Sagara,2027-05-23,2027-05-26${value}\n`;
  await network("POST", "/api/import", { csv: csv(",microplan_link", `,${microplan}`), save: true });
  assert.equal((await network("POST", "/api/import", { csv: csv("", ""), save: true })).json.unchanged, 1);
  const own = async (call) => (await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.name === "Polio nine");
  assert.equal((await own(network)).microplan, microplan);
  // Being invited is not enough; both sides must have accepted
  await trust("POST", "/api/rounds", plan);
  const { id: roundId } = await round();
  await cell("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  await trust("POST", `/api/rounds/${roundId}/invite`, { campaign: (await own(network)).id });
  assert.equal(await seenBy(network), undefined);
  await network("POST", `/api/rounds/${roundId}/answer`, { answer: "yes" });
  assert.equal(await seenBy(network), microplan);
  assert.doesNotMatch((await client()("GET", "/calendar.ics")).text + (await client()("GET", "/api/rounds")).text, /files\.example/);
});

test("a calendar made before the microplan link still opens", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const dir = mkdtempSync("/tmp/calendar-");
  const old = new DatabaseSync(`${dir}/c.db`);
  old.exec("CREATE TABLE orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, code TEXT); INSERT INTO orgs VALUES ('o','Trust','partner',NULL); CREATE TABLE campaigns (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id), reference TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (org_id, reference)); INSERT INTO campaigns VALUES ('c','o','R','Polio','Polio','2027-01-01','2027-01-02','planned','Excel',1,1)");
  old.close();
  const store = openStore(`${dir}/c.db`);
  assert.equal(store.campaigns()[0].name, "Polio");
  assert.equal(store.saveCampaign("o", { reference: "R", name: "Polio", category: "Polio", start: "2027-01-01", end: "2027-01-02", status: "planned", source: "Excel", districts: [], microplan: "https://x.example/" }).result, "updated");
  assert.equal(store.microplans().get("c"), "https://x.example/");
  store.close();
  rmSync(dir, { recursive: true });
});

/* ---------- ask the calendar ---------- */
const askRules = { find: districtFinder(districts), today: TODAY, shown: [["a"], ["a", "b"]] };
const one = (check) => ({ kind: "checks", checks: [check] });

test("a form from the AI is checked before it is used", () => {
  const read = (form) => readForm(form, askRules);
  assert.deepEqual(read(one({ check: "dates", district: "ashwati", start: "2027-02-01", end: null, category: "polio", only: null, item: null })), one({ check: "dates", district: "D1", start: "2027-02-01", end: "2027-02-01", category: "Polio" }));
  assert.deepEqual(read(one({ check: "coming", district: "Atlantis" })), { kind: "unclear", missing: "district", said: "Atlantis" });
  assert.equal(read(one({ check: "dates", district: "D1", start: "2027-02-31" })).missing, "dates");
  assert.equal(read(one({ check: "dates", district: "D1", start: "2027-02-05", end: "2027-02-01" })).missing, "dates");
  assert.equal(read(one({ check: "dates", start: "2027-02-05" })).missing, "district");
  assert.equal(read(one({ check: "delete", district: "D1" })).missing, "question");
  assert.deepEqual(read(one({ check: "campaign", item: 2 })), one({ check: "campaign", ids: ["a", "b"] }));
  assert.equal(read(one({ check: "campaign", item: 9 })).missing, "item");
  assert.equal(read({ kind: "checks", checks: Array(4).fill({ check: "coming" }) }).kind, "too_many");
  for (const bad of [null, "x", { kind: "admin" }, { kind: "checks" }, one(null), one({ check: "campaign", ids: [{}] })]) assert.equal(read(bad).kind, "unclear");
  const twins = districtFinder([{ code: "A", name: "Same", state: "S1" }, { code: "B", name: "Same", state: "S2" }]);
  assert.equal(readForm(one({ check: "coming", district: "Same" }), { ...askRules, find: twins }).missing, "district");
  assert.equal(readForm(one({ check: "coming", district: "Same (S2)" }), { ...askRules, find: twins }).checks[0].district, "B");
});

test("answers use the calendar's own rules, and suggestions never repeat a question", () => {
  const campaigns = [c("a", "2027-02-01", "2027-02-03", "Vitamin A"), c("b", "2027-02-04", "2027-02-05", "Measles-rubella"), c("x", "2027-02-01", "2027-02-03", "Polio", ["D1"], { status: "cancelled" })];
  const overlaps = findOverlaps(campaigns, 7).map((o) => ({ ...o, joint: [], settled: false, decision: null }));
  const context = { ...askRules, campaigns, overlaps, windowDays: 7, nameOf: (code) => districts.find((d) => d.code === code).name, here: null };
  const say = (check, asked) => replyTo(readForm(one(check), context), context, asked);
  const taken = say({ check: "dates", district: "D1", start: "2027-02-02", end: "2027-02-04", category: "Vitamin A" });
  assert.equal(taken.answers[0].title, "Ashwati, 2 Feb 2027 to 4 Feb 2027, Vitamin A");
  assert.deepEqual(taken.answers[0].rows.map((r) => [r.ids[0], r.type]), [["a", "clash"], ["b", "combine"]]);
  assert.match(taken.answers[0].text, /Nearest clear dates: 22 Jan 2027 to 24 Jan 2027/);
  const other = taken.next[0].form; // "What about 22 to 24 January?"
  const clear = replyTo(other, context, [taken.form]);
  assert.match(clear.answers[0].text, /These dates are clear/);
  assert.deepEqual(clear.next[0].form, { kind: "add", draft: { category: "Vitamin A", districts: ["D1"], start: "2027-01-22", end: "2027-01-24" } });
  assert.ok(!replyTo(taken.form, context, [other]).next.some((s) => JSON.stringify(s.form) === JSON.stringify(other)));
  assert.match(say({ check: "dates", district: "D1", start: "2026-12-01" }).answers[0].text, /have passed/);
  assert.match(say({ check: "free", district: "D1", start: "2027-02-01", days: 3 }).answers[0].text, /13 Feb 2027 to 15 Feb 2027/);
  assert.deepEqual(say({ check: "coming", district: "D1" }).answers[0].rows.map((r) => r.ids[0]), ["a", "b"]);
  assert.equal(say({ check: "coming", district: "D2", ...{ start: "2027-01-01", end: "2027-01-31" } }).next[0].label, "What about February 2027?");
  assert.match(say({ check: "overlaps", only: "combine" }).answers[0].text, /1 chance to combine. 1 still open/);
  const both = replyTo({ kind: "checks", checks: [{ check: "coming", district: "D1" }, { check: "coming", district: "D2" }] }, context);
  assert.deepEqual(both.next[0].form.checks.map((x) => [x.check, x.district]), [["overlaps", "D1"], ["overlaps", "D2"]]); // about both lists
  assert.match(say({ check: "campaign", ids: ["gone"] }).answers[0].text, /no longer/);
});

test("a message it cannot answer leads back to the conversation, with new suggestions each time", () => {
  const campaigns = [c("a", "2027-02-01", "2027-02-03", "Vitamin A"), c("b", "2027-02-04", "2027-02-05", "Measles-rubella"), c("d", "2027-04-01", "2027-04-02", "Polio", ["D2"])];
  const overlaps = findOverlaps(campaigns, 7).map((o) => ({ ...o, joint: [], settled: false, decision: null }));
  const context = { ...askRules, campaigns, overlaps, windowDays: 7, nameOf: (code) => districts.find((d) => d.code === code).name, here: null };
  const lost = { kind: "unrelated" }, labels = (asked, form = lost) => replyTo(form, context, asked).next.map((s) => s.label);
  assert.deepEqual(labels([]), ["What is coming to Ashwati?", "When is Ashwati free next?", "Which overlaps still need a decision?"]); // the busiest district
  assert.equal(new Set([...labels([]), ...labels([lost])]).size, 6);
  assert.equal(new Set([...labels([lost]), ...labels([lost, { kind: "read_only" }])]).size, 6);
  const belur = one({ check: "coming", district: "D2" });
  assert.deepEqual(labels([belur]), ["When is Belur, North free next?", "What overlaps in Belur, North?", "What is on in the next 2 weeks?"]); // not the question already asked
  assert.deepEqual(labels([lost, belur]), labels([belur])); // earlier off-topic messages do not push the district away
  // Every suggestion is a form that passes the check unchanged, or it could be offered again after it was used
  [[], [lost], [lost, lost], [belur]].forEach((asked) => replyTo(lost, context, asked).next.forEach((s) => assert.deepEqual(JSON.stringify(readForm(s.form, context)), JSON.stringify(s.form))));
  assert.match(replyTo(one({ check: "overlaps", open: true }), context).answers[0].text, /1 overlap still open/);
  assert.equal(replyTo(lost, { ...context, campaigns: [], overlaps: [] }).next.length, 3);
});

test("adding a campaign in the chat asks only for what is missing, warns about overlaps, and ends in a summary", () => {
  const base = { ...askRules, districts, campaigns: [c("a", "2027-03-02", "2027-03-03", "Vitamin A"), c("m", "2027-03-04", "2027-03-05", "Measles-rubella", ["D2"])], overlaps: [], windowDays: 7, nameOf: (code) => districts.find((d) => d.code === code).name, here: null, me: "Trust" };
  const asked = [];
  /** One message, as the AI reads it. */
  const say = (campaign, question = "") => { const context = { ...base, open: openDraft(asked), question }, form = readForm({ kind: "add", campaign }, context); assert.deepEqual(readForm(form, context), form); const reply = replyTo(form, context, asked); asked.push(form); return reply; };
  const press = (s) => { assert.deepEqual(readForm(s.form, base), s.form); const reply = replyTo(s.form, base, asked); asked.push(s.form); return reply; };
  const draft = () => asked.at(-1).draft, text = (r) => [r.text, ...r.answers.map((a) => a.text)].join(" ");

  const empty = say({});
  assert.match(empty.text, /Which type of campaign/);
  assert.ok(empty.next.length > 1 && empty.next.every((s) => s.form.draft.category));
  assert.match(text(say({ category: "polio" })), /Which districts/);
  assert.match(text(say({ districts: ["Atlantis"] })), /“Atlantis” is not a district in this calendar. Which districts/);
  const dates = say({ districts: ["ashwati"] });
  assert.match(text(dates), /Which dates.*21 Jan 2027 to 25 Jan 2027 is clear/);
  assert.match(text(say({ start: "2026-01-01", end: "2026-01-05" })), /first day must be after today/);
  const last = say({ start: "2027-03-01" });
  assert.match(text(last), /last day/);
  assert.deepEqual(last.next.map((s) => s.form.draft.end), ["2027-03-03", "2027-03-05", "2027-03-07"]);
  const clash = say({ end: "2027-03-03" });
  assert.match(clash.answers[0].title, /^New campaign: Polio, Ashwati, 1 Mar 2027 to 3 Mar 2027$/);
  assert.match(text(clash), /1 chance to combine on or near these dates. Nearest clear dates/);
  assert.deepEqual([clash.answers[0].rows[0].ids, clash.answers[0].rows[0].type], [["a"], "combine"]);
  assert.deepEqual(clash.next.map((s) => s.label.split(/ |:/)[0]), ["Use", "Join", "Keep"]);
  const named = say({ accept: "keep_dates" }, "keep them");
  assert.equal(draft().kept, true);
  assert.equal(named.next[0].label, "Polio Ashwati, Mar 2027");
  assert.match(text(say({ name: "Buy now" }, "call it Winter round")), /What should it be called/); // not the person's words
  const ready = say({ name: "Winter round" }, "call it Winter round");
  assert.deepEqual(ready.card.map(([k]) => k), ["Name", "Organisation", "Type", "District", "Dates", "Status", "On or near these dates"]);
  assert.deepEqual(ready.next.map((s) => s.label), ["Create campaign", "Change something", "Open the form instead"]);
  assert.equal(ready.next[0].create, true);
  assert.deepEqual(ready.next[2].add, { category: "Polio", districts: ["D1"], start: "2027-03-01", end: "2027-03-03", name: "Winter round" });
  assert.ok(say({}, "yes").card); // a typed yes only shows the summary again

  // Corrections: only that part changes, and new dates are checked again
  assert.match(text(say({ start: "2027-03-02" })), /combine/);
  assert.deepEqual([draft().start, draft().end, draft().name, draft().kept], ["2027-03-02", "2027-03-04", "Winter round", undefined]);
  assert.ok(say({ accept: "suggestion" }).card);
  assert.deepEqual([draft().start, draft().end], ["2027-03-11", "2027-03-13"]);
  assert.match(text(say({ districts: ["Ashwati", "Belur, North"], status: "confirmed" })), /Which dates do you want|Please check/);
  assert.deepEqual([draft().districts, draft().status], [["D1", "D2"], "confirmed"]);
  const change = press({ form: { kind: "add", draft: draft(), change: true } });
  if (change.next.length === 5) assert.match(text(press(change.next[3])), /What should it be called/);

  // A question in between does not lose the draft, and clear dates found that way can be used
  const between = replyTo(readForm(one({ check: "coming", district: "D2" }), base), base, asked);
  assert.deepEqual(between.next.at(-1), { label: "Continue with the new campaign", form: { kind: "add", draft: draft() } });
  const free = replyTo(readForm(one({ check: "free", district: "D1", days: 3 }), base), base, asked);
  assert.deepEqual([free.next[0].label, free.next[0].form.draft.districts], ["Use these dates for the new campaign", ["D1", "D2"]]);
  say({ is_new: true, category: "Deworming" });
  assert.deepEqual(draft(), { category: "Deworming" });
  assert.match(say({ accept: "stop" }).text, /Nothing was created/);
  assert.equal(openDraft(asked), null);
  assert.equal(openDraft([{ kind: "add", draft: {} }, { kind: "created", id: "a" }]), null);
  assert.deepEqual(readForm({ kind: "add", draft: { category: 5, districts: "x", start: "2027-02-31", kept: "yes", name: {}, secret: 1 } }, base).draft, { category: "5", name: "[object Object]" });
  assert.deepEqual(readForm({ kind: "add", draft: { districts: ["s1"] } }, { ...base, districts: [{ code: "D1", name: "Ashwati", state: "S1" }] }).draft.districts, ["D1"]); // a whole state
});

test("the chat creates a campaign only with the button, once, and for the signed-in organisation", async (t) => {
  let result, sent;
  const { client, signedIn, store } = await start(t, { readQuestion: async (q) => { sent = q; return result; } });
  const trust = await signedIn("Child Health Trust"), count = () => store.campaigns().length, before = count();
  const place = store.districts()[0].name;
  result = { kind: "add", draft: { name: "Injected" }, campaign: { category: "Cholera vaccination", districts: [place], start: "2028-06-01", end: "2028-06-03", name: "Monsoon round" } };
  const first = (await trust("POST", "/api/ask", { question: "Add a cholera vaccination called Monsoon round" })).json;
  assert.equal(first.form.draft.name, "Monsoon round");
  assert.ok(first.card);
  result = { kind: "add", campaign: {} };
  const yes = (await trust("POST", "/api/ask", { question: "yes, create it", history: [{ question: "x", form: first.form }] })).json;
  assert.ok(yes.card);
  assert.deepEqual([sent.adding.waiting_for, sent.adding.districts], ["ready", [place]]); // names, not codes
  assert.equal(count(), before);

  assert.equal((await client()("POST", "/api/ask/create", { form: yes.form })).status, 401);
  assert.ok(!(await trust("POST", "/api/ask/create", { form: { kind: "add", draft: { category: "Polio" } } })).json.card); // not complete: it asks
  assert.equal((await trust("POST", "/api/ask/create", { form: { kind: "unrelated" } })).status, 400);
  assert.equal(count(), before);
  const made = (await trust("POST", "/api/ask/create", { form: yes.form })).json;
  const saved = store.campaigns().find((x) => x.id === made.form.id);
  assert.deepEqual([saved.name, saved.org, saved.status, saved.start, saved.end], ["Monsoon round", "Child Health Trust", "planned", "2028-06-01", "2028-06-03"]);
  assert.match(made.text, /^Created\./);
  assert.equal((await trust("POST", "/api/ask/create", { form: yes.form })).status, 409);
  assert.equal(count(), before + 1);
  // Someone else would now clash, so the summary is not saved without asking
  const other = (await (await signedIn("Immunisation Alliance"))("POST", "/api/ask/create", { form: yes.form })).json;
  assert.match(other.answers[0].text, /1 clash on or near these dates/);
  assert.equal(count(), before + 1);
  // Opened again: the draft does not clash with the campaign it became
  const { replies } = (await trust("POST", "/api/ask/run", { forms: [yes.form, made.form] })).json;
  assert.ok(replies[0].card);
  assert.equal(replies[1].answers[0].rows[0].ids[0], saved.id);
});

test("the chat counts and filters, includes places with none, and says what it could not use", () => {
  const camp = (id, org, category, districts, start, end, status = "planned") => ({ id, name: id, org, category, districts, start, end, status, source: org === "HCM" ? "HCM" : "Partner tool" });
  const a = camp("a", "HCM", "Polio", ["D1", "D2"], "2027-01-10", "2027-01-12", "confirmed"), b = camp("b", "Trust", "Deworming", ["D1"], "2027-01-11", "2027-02-02"), x = camp("x", "Trust Two", "Polio", ["D1"], "2027-03-01", "2027-03-02", "cancelled"), old = camp("old", "HCM", "Polio", ["D3"], "2026-01-01", "2026-01-02");
  const overlaps = [{ a, b, type: "clash", reason: "r", districts: ["D1"], joint: [], talking: [], settled: false, start: "2027-01-10", end: "2027-02-02", decision: null }];
  const districts = [["D1", "S1"], ["D2", "S1"], ["D3", "S2"]].map(([code, state]) => ({ code, name: `Name ${code}`, state }));
  const context = { campaigns: [a, b, x, old], overlaps, districts, orgs: ["HCM", "Trust", "Trust Two", "Malaria Relief Network"], me: "Trust", today: "2026-12-30", windowDays: 7, shown: [], here: null, nameOf: (d) => `Name ${d}`, find: (d) => districts.find((p) => [p.code, p.name].includes(d))?.code };
  const run = (check, extra = {}) => { const form = readForm({ kind: "checks", checks: [check], ...extra }, context); assert.deepEqual(readForm(form, context), form); return replyTo(form, context); };
  const counts = (check) => run({ check: "count", ...check }).answers[0].groups.map((g) => `${g.label}:${g.count}`);
  assert.deepEqual(counts({ for_each: "district" }), ["Name D1:2", "Name D2:1", "Name D3:0"]);
  assert.deepEqual(counts({ for_each: "district", category: "Polio", order: "fewest" }), ["Name D3:0", "Name D1:1", "Name D2:1"]);
  assert.match(run({ check: "count", for_each: "district", order: "fewest" }).answers[0].text, /Name D3 has none\. 2 campaigns in all, and one can count in more than one district/);
  assert.deepEqual(counts({ for_each: "district", district: "S1" }), ["Name D1:2", "Name D2:1"]); // a whole state
  assert.deepEqual(counts({ for_each: "state" }), ["S1:2", "S2:0"]);
  assert.deepEqual(counts({ for_each: "month", start: "2027-01-01", end: "2027-03-31" }), ["January 2027:2", "February 2027:1", "March 2027:0"]);
  assert.deepEqual(counts({ for_each: "organisation", measure: "clashes" }), ["HCM:1", "Trust:1"]);
  assert.deepEqual(counts({ for_each: "organisation", measure: "clashes", organisation: "me" }), ["Trust:1"]);
  assert.deepEqual([counts({ for_each: "status" }), counts({ for_each: "source" }), counts({ for_each: "type" })], [["confirmed:1", "planned:1"], ["HCM:1", "Partners:1"], ["Deworming:1", "Polio:1"]]);
  assert.match(run({ check: "count", for_each: "organisation", measure: "chances_to_combine" }).answers[0].text, /No chances to combine found/);

  assert.match(run({ check: "count", for_each: "month" }).answers[0].text, /None after February 2027/);
  assert.match(replyTo({ kind: "checks", checks: [{ check: "count", measure: "campaigns", for_each: "state", order: "most" }] }, { ...context, campaigns: [a, { ...b, districts: [] }] }).answers[0].text, /2 campaigns in all\. 1 of them has no district yet/);
  assert.match(run({ check: "count", for_each: "source" }).answers[0].text, /HCM and Partners have the same/);

  const ids = (check) => run(check).answers[0].rows.map((r) => r.ids[0]);
  assert.deepEqual([ids({ check: "coming", status: "confirmed" }), ids({ check: "coming", status: "cancelled" }), ids({ check: "coming", source: "partner" }), ids({ check: "coming", organisation: "me" }), ids({ check: "coming", district: "S2", start: "2025-12-01" }), ids({ check: "coming", status: "any", source: "any" })], [["a"], ["x"], ["b"], ["b"], ["old"], ["a", "b"]]);
  assert.deepEqual([ids({ check: "coming", category: "worm" }), ids({ check: "coming", category: "Polio" }), ids({ check: "coming", category: "xyz" })], [["b"], ["a"], []]); // part of a type is enough
  assert.match(run({ check: "coming", status: "confirmed", source: "hcm" }).answers[0].title, /confirmed, HCM campaigns/);
  assert.deepEqual([run({ check: "overlaps", status: "confirmed", organisation: "Trust" }).answers[0].rows.length, run({ check: "overlaps", status: "planned", organisation: "Trust" }).answers[0].rows.length], [0, 1]); // one campaign must fit both
  assert.equal(run({ check: "count", for_each: "none", measure: "clashes", open: true }).form.checks[0].check, "overlaps");
  assert.equal(run({ check: "coming", organisation: "malaria relief" }).form.checks[0].organisation, "Malaria Relief Network");
  assert.match(run({ check: "coming", organisation: "Nobody" }).text, /“Nobody” is not an organisation with campaigns in this calendar\. Which organisation/);
  assert.match(replyTo(readForm({ kind: "checks", checks: [{ check: "coming", organisation: "me" }] }, { ...context, me: null }), context).text, /Sign in first/);
  assert.equal(run({ check: "dates", district: "S1", start: "2027-05-01" }).form.missing, "district"); // dates need one district

  const noted = run({ check: "coming" }, { unused: ["under 5", " school  exams ", 7] });
  assert.equal(noted.note, "I could not take this into account: “under 5”, “school exams”.");
  assert.equal(run({ check: "coming" }).note, undefined);
  for (const by of ["district", "state", "organisation", "type", "month", "status", "source"]) for (const measure of ["campaigns", "clashes"]) {
    const { next, answers } = run({ check: "count", for_each: by, measure });
    next.forEach((s) => assert.deepEqual(readForm(s.form, context), s.form));
    const zoomed = replyTo(next[0].form, context).answers[0];
    assert.equal(zoomed.rows.length, answers[0].groups[0].count, `${measure} by ${by}`); // the list shows as many as the count said
  }
});

test("the engine answers every question in questions.js as worked out by hand", () => {
    for (const [question, plan, want] of questions) {
    const context = { ...sample, question }, form = readForm(plan, context), reply = replyTo(form, context);
    assert.equal(problem(reply, want), null, question);
    assert.deepEqual(readForm(form, context), form, question); // the browser sends it back
    (reply.next || []).filter((s) => s.form).forEach((s) => assert.deepEqual(readForm(s.form, context), s.form, `${question} > ${s.label}`));
  }
});

test("days are added up as described, for each group too", () => {
  const calc = (c) => replyTo(readForm({ kind: "checks", checks: [{ check: "calc", ...c }] }, sample), sample).answers[0];
  assert.deepEqual(calc({ calc: "total_days", for_each: "month", order: "most" }).groups.map((g) => [g.label, g.count]), [["February 2027", 23], ["March 2027", 20], ["January 2027", 10], ["December 2026", 0]]);
  assert.deepEqual(calc({ calc: "busy_days", for_each: "district", order: "fewest" }).groups.map((g) => [g.label, g.count]), [["Hampi", 0], ["Kaveri", 5], ["Sagara", 10], ["Ashwati", 15], ["Belur", 20]]);
  const gaps = calc({ calc: "longest_gap", for_each: "district" });
  assert.equal(gaps.groups[0].text, "42 days, 6 Feb 2027 to 19 Mar 2027");
  assert.match(gaps.text, /2 districts left out/); // one campaign or none has no gap
  assert.match(calc({ calc: "longest_gap", district: "Hampi", start: "2027-03-01", end: "2027-03-31" }).text, /all 31 days are free/);
  // A campaign that is already running counts from today
  const running = { ...sample, today: "2027-02-10" };
  assert.match(replyTo(readForm({ kind: "checks", checks: [{ check: "calc", calc: "total_days", district: "Belur" }] }, running), running).answers[0].text, /^11 days, over 1 campaign\. .*Only days inside/);
  assert.equal(calc({ calc: "nonsense" }), undefined);
});

test("a query runs on a copy that holds only public data, and can do nothing else", async () => {
  const tables = copyFor({ ...sample, campaigns: sample.campaigns.map((c) => ({ ...c, microplan: "https://secret.example", orgId: "org-secret" })) });
  assert.doesNotMatch(JSON.stringify(tables), /secret/);
  await Promise.all(searches.map(async ([question, sql, want]) => {
    let found = await runQuery(sql, tables);
    while (found.busy) { await new Promise((r) => setTimeout(r, 100)); found = await runQuery(sql, tables); }
    assert.equal(tableProblem(replyTo({ kind: "search", sql, meaning: question }, { ...sample, found }), want), null, question);
  }));
  for (const bad of ["DELETE FROM campaigns", "SELECT 1; DROP TABLE campaigns", "ATTACH 'data/calendar.db' AS x", "PRAGMA query_only = OFF", "SELECT load_extension('x')", "SELECT randomblob(900000000) AS x", "WITH x AS (SELECT 1) DELETE FROM campaigns", "SELECT nothing FROM campaigns"]) {
    const r = await runQuery(bad, tables);
    assert.ok(r.error || (r.rows.length === 1 && r.columns.length === 1 && bad.includes("; DROP")), bad); // only the first statement is run
  }
  assert.equal((await runQuery("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) AS c FROM n", tables)).error, "The query took too long");
  assert.equal((await runQuery("SELECT json_extract('{}', name) AS x FROM campaigns", tables)).error, "The query failed while it was running"); // SQLite would quote the name
});

test("Ask AI tells each person only the results they may see, and whether a campaign really runs", async (t) => {
  const { client, signedIn, store } = await start(t), forms = (...checks) => ({ forms: checks.map((c) => ({ kind: "checks", checks: [c] })) });
  const id = (name) => store.all("SELECT id FROM orgs WHERE name = ?", name)[0].id, trustId = id("Child Health Trust"), netId = id("Malaria Relief Network");
  const add = (org, key, x) => store.addPastResult(org, key, { key, category: "Polio", district: "DEMO_ASHWATI", start: "2026-06-01", end: "2026-06-05", target: 1000, reached: 437, cause: "transport", ...x });
  add(netId, "p1", { missed: "Brick kilns", worked: "Radio call", shared: 1 });
  add(netId, "p2", { district: "DEMO_SAGARA", missed: "Hidden valley", note: "Private note", shared: 0 });
  const ask = async (who, ...checks) => JSON.stringify((await who("POST", "/api/ask/run", forms(...checks))).json.replies), both = [{ check: "results" }, { check: "missed" }];
  const trust = await signedIn("Child Health Trust"), net = await signedIn("Malaria Relief Network"), cell = await signedIn("State Coordination Cell");
  const guest = await ask(client(), ...both);
  assert.doesNotMatch(guest, /Brick|Hidden|Private|437|43\.7|Malaria Relief/);
  assert.match(guest, /Sign in/);
  const own = await ask(net, ...both);
  assert.match(own, /Brick kilns.*Hidden valley|Hidden valley.*Brick kilns/);
  assert.match(own, /44% reached/);
  const all = await ask(cell, ...both);
  assert.match(all, /Malaria Relief Network/);
  assert.match(all, /Hidden valley/);
  const other = await ask(trust, ...both);
  assert.doesNotMatch(other, /Hidden|Private|44%|437/);
  if (store.unverified().has(trustId)) assert.match(other, /must be verified/); else assert.match(other, /"level":"many"/);
  // Asking by name does not reveal whose lesson it is
  assert.doesNotMatch(await ask(trust, { check: "results", category: "Polio", organisation: "Malaria Relief Network" }), /Radio call|"level":"many"/);
});

test("a campaign runs only once its start is confirmed", () => {
  const now = { ...sample, today: "2027-02-04" }, run = (check) => replyTo(readForm({ kind: "checks", checks: [check] }, now), now);
  const running = run({ check: "coming", progress: "running" });
  assert.deepEqual(running.answers[0].rows.map((r) => r.ids[0]), ["d"]);
  assert.match(running.answers[0].text, /1 more should have started, but the organisation has not confirmed it/);
  assert.equal(running.next[0].label, "Which starts are not confirmed?");
  assert.deepEqual(replyTo(running.next[0].form, now).answers[0].rows.map((r) => r.ids[0]), ["c"]);
  // Planning in a district with an open alert starts with the warning, also while adding a campaign
  assert.match(run({ check: "free", district: "Ashwati" }).answers[0].text, /^Emergency alert: Suspected cholera in Ashwati/);
  assert.match(replyTo(readForm({ kind: "add", campaign: { category: "Polio", districts: ["Ashwati"] } }, now), now).note, /Suspected cholera/);
  assert.equal(replyTo(readForm({ kind: "add", campaign: { category: "Polio", districts: ["Kaveri"] } }, now), now).note, undefined);
});

test("a query that fails is written again, and Claude is never told what was found", async () => {
  const tables = copyFor(sample), good = "SELECT name FROM campaigns LIMIT 1", none = "SELECT name FROM campaigns WHERE name = 'x'";
  const go = async (...answers) => { const seen = []; const r = await search({ question: "q", tables, write: async (x) => { seen.push(structuredClone(x)); return { possible: "yes", meaning: "All", ...answers[Math.min(seen.length, answers.length) - 1] }; } }); return { ...r, seen }; };
  const mended = await go({ sql: "SELECT nam FROM campaigns" }, { sql: good });
  assert.equal(mended.found.rows.length, 1);
  assert.match(mended.seen[1].tries[0].problem, /no such column/);
  const empty = await go({ sql: none });
  assert.deepEqual([empty.seen.length, empty.found.rows.length, empty.form.sql], [2, 0, none]);
  assert.doesNotMatch(JSON.stringify([mended, empty].flatMap((r) => r.seen).map(({ tables: _, ...x }) => x)), /Campaign [a-i]/);
  assert.ok(mended.seen.every((x) => x.tables === undefined));
  const failed = await go({ sql: "SELECT nam FROM campaigns" });
  assert.deepEqual([failed.seen.length, failed.form.sql], [3, undefined]);
  assert.equal((await go({ possible: "no" })).form.kind, "unsupported");
  assert.equal((await go({ possible: "sign_in" })).form.missing, "sign_in");
  // Only a query that this server made is run again
  assert.deepEqual(readSearch(mended.form), mended.form);
  for (const change of [{ sql: "SELECT 1 AS x" }, { meaning: "Something else" }, { proof: "00" }, { proof: null }]) assert.deepEqual(readSearch({ ...mended.form, ...change }), { kind: "search" });
});

test("a question that no step can answer gets a special search in the chat", async (t) => {
  let raw = { kind: "search" }, writes = 0, sql = "SELECT campaign_id, name, start_date FROM campaigns ORDER BY name", earlier;
  const { client } = await start(t, { readQuestion: async (q) => { earlier = q.earlier; return raw; }, writeQuery: async () => { writes++; return { possible: "yes", sql, meaning: "All campaigns, by name" }; } });
  const guest = client(), { json: reply } = await guest("POST", "/api/ask", { question: "Something unusual" });
  assert.deepEqual([reply.special, reply.answers[0].title, reply.answers[0].table.columns], [true, "All campaigns, by name", ["name", "start date"]]);
  const { campaigns } = (await guest("GET", "/api/campaigns")).json;
  assert.ok(reply.answers[0].table.rows.every((r) => campaigns.some((c) => c.id === r.id && c.name === r.cells[0])));
  // Opened again: the same query, without Claude. One that was changed on the way is not run
  const again = (await guest("POST", "/api/ask/run", { forms: [reply.form, { ...reply.form, sql: "SELECT 1 AS x" }] })).json.replies;
  assert.deepEqual(again[0].answers, reply.answers);
  assert.match(again[1].text, /Ask this question again/);
  assert.equal(writes, 1);
  // Steps that do not fit together lead to a search too, and Claude is told the earlier query, not its result
  raw = { kind: "checks", checks: [{ check: "sets", op: "both", a: 1, b: 2 }] };
  assert.equal((await guest("POST", "/api/ask", { question: "And another", history: [{ question: "Something unusual", form: reply.form }] })).json.special, true);
  assert.deepEqual(earlier[0].form, { kind: "search", title: "All campaigns, by name", sql });
  raw = { kind: "help", topic: "clash" };
  assert.match((await guest("POST", "/api/ask", { question: "What is a clash?" })).json.text, /Usually one moves its dates/);
});

test("steps are checked before they run, and what they did is shown", () => {
  const run = (...checks) => { const form = readForm({ kind: "checks", checks }, sample); return replyTo(form, sample); };
  const count = { check: "count", measure: "campaigns", for_each: "district", order: "most" };
  const busiest = run({ ...count, take: 1 }, { check: "free", use: [1] });
  assert.deepEqual([busiest.steps.map((s) => s.n), busiest.answers.length], [[1], 1]);
  assert.match(busiest.steps[0].text, /Ashwati has the most: 4 campaigns/);
  // A tie is settled by name, and said
  assert.match(run({ ...count, for_each: "organisation", take: 1 }, { check: "coming", use: [1] }).steps[0].text, /Child Health Trust and HCM are level, so this uses Child Health Trust, first by name/);
  assert.match(run({ ...count, category: "HPV vaccination", at_least: 1 }, { check: "coming", use: [1] }).answers[0].text, /Step 1 found nothing/);
  assert.match(run({ check: "free", district: "Belur", start: "2027-02-01", end: "2027-02-28", days: 5 }).answers[0].text, /no clear dates in that time. The first after it are 28 Feb 2027/);
  // Steps that do not fit together
  for (const bad of [[{ check: "free", use: [1] }], [count, { check: "free", use: [2] }], [count, { check: "sets", op: "both", a: 1, b: 1 }], [count, { ...count, for_each: "month" }, { check: "sets", op: "both", a: 1, b: 2 }], [{ check: "overlaps" }, { check: "coming", use: [1] }], [{ ...count, for_each: "organisation" }, { check: "free", use: [1] }], [count, { check: "sets", op: "drop", a: 1, b: 2 }]]) assert.equal(run(...bad).form.kind, "unclear", JSON.stringify(bad));
  assert.equal(run(...Array(6).fill(count)).form.kind, "too_many");
  // The quietest district for a new campaign: the steps are shown, and kept when it is opened again
  const added = replyTo(readForm({ kind: "add", campaign: { category: "Polio" }, checks: [{ ...count, order: "fewest" }] }, sample), sample);
  assert.match(added.steps[0].text, /Hampi has none/);
  assert.deepEqual(readForm(added.form, sample), added.form);
  assert.equal(added.next[0].form.how, undefined);
  assert.match(replyTo(readForm({ kind: "add", campaign: { category: "Polio" }, checks: [{ ...count, category: "Vitamin A", order: "fewest" }] }, sample), sample).steps[0].text, /Hampi and Sagara are level, so this uses Hampi/);
  const has = (category) => ({ ...count, category, at_least: 1 }), only = run(has("Polio"), has("Vitamin A"), { check: "sets", op: "but_not", a: 1, b: 2 });
  assert.deepEqual(only.next.map((s) => s.label), ["What is coming there?", "When is it free next?"]);
  assert.deepEqual(replyTo(only.next[0].form, sample).answers[0].rows.map((r) => r.ids[0]), ["e", "f"]);
  // The goal puts the fitting suggestions first
  const labels = (goal) => replyTo(readForm({ kind: "checks", goal, checks: [{ check: "coming", district: "Ashwati" }] }, sample), sample).next.map((s) => s.label);
  assert.deepEqual([labels("planning")[0], labels("clashes")[0]], ["When is Ashwati free next?", "Do any of these overlap?"]);
  assert.ok(run({ check: "overlaps", only: "clash" }).next.some((s) => s.label === "Which could be settled by moving one campaign?"));
});

test("the chat repeats only words that are in the question, and never sends the signed-in organisation's name", async (t) => {
  let sent;
  const { signedIn } = await start(t, { readQuestion: async (r) => { sent = r; return { kind: "checks", checks: [{ check: "coming", organisation: "me" }], not_used: ["under  5", "call this number", "un"] }; } });
  const trust = await signedIn("Child Health Trust"), first = (await trust("POST", "/api/ask", { question: "Our campaigns for children under 5?" })).json;
  assert.equal(first.note, "I could not take this into account: “under 5”.");
  assert.equal(first.form.checks[0].organisation, "Child Health Trust");
  await trust("POST", "/api/ask", { question: "and in March?", history: [{ question: "Ours?", form: first.form }] });
  assert.deepEqual(sent.earlier[0].form, { kind: "checks", checks: [{ check: "coming", organisation: "me" }] });
});

test("only questions and district names reach the AI, and its failure is explained", async (t) => {
  const seen = [];
  let result = one({ check: "coming", district: "Chandrapuri" });
  const { client, store } = await start(t, { readQuestion: async (q) => { seen.push(q); if (result instanceof Error) throw result; return result; } });
  const call = client();
  assert.equal((await call("GET", "/api/bootstrap")).json.askEnabled, true);
  const first = (await call("POST", "/api/ask", { question: "What is coming to Chandrapuri?" })).json;
  assert.ok(first.answers[0].rows.length > 0);
  // The browser's copy of the conversation can be changed by anyone, so it is checked too
  await call("POST", "/api/ask", { question: "and Sagara?", here: "nope", history: [{ question: "x", form: { ...first.form, secret: "s" } }, { question: "y", form: one({ check: "campaign", ids: ["id-1"] }) }] });
  assert.deepEqual(seen[1].earlier, [{ question: "x", form: one({ check: "coming", district: "Chandrapuri" }) }, { question: "y", form: one({ check: "campaign" }) }]);
  assert.equal(seen[1].here, null);
  const sent = JSON.stringify(seen);
  store.campaigns().forEach((x) => assert.ok(!sent.includes(x.name) && !sent.includes(x.id)));
  store.all("SELECT name FROM orgs").forEach((o) => assert.ok(!sent.includes(`"${o.name}"`)));
  assert.equal((await call("GET", "/api/metrics")).json.questions, 2);
  assert.ok(!JSON.stringify(store.all("SELECT * FROM events")).includes("Sagara")); // the text is not kept
  const again = (await call("POST", "/api/ask/run", { forms: [first.form, { kind: "junk" }] })).json.replies;
  assert.deepEqual(again[0].answers, first.answers);
  assert.equal(again[1].form.kind, "unclear");
  assert.equal(seen.length, 2); // running saved forms does not use the AI
  assert.equal((await call("POST", "/api/ask", { question: "a".repeat(301) })).status, 400);
  assert.equal((await call("POST", "/api/ask", { question: " " })).status, 400);
  const log = console.error; console.error = () => {};
  t.after(() => { console.error = log; });
  result = new Error("down");
  const failed = await call("POST", "/api/ask", { question: "What is coming?" });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(failed.json.message, /down/);
  let last;
  for (let i = 0; i < 20; i++) last = await call("POST", "/api/ask", { question: "What is coming?" });
  assert.equal(last.status, 429);
});

test("without an AI key, questions are off and the rest works", async (t) => {
  const call = (await start(t)).client();
  assert.equal((await call("GET", "/api/bootstrap")).json.askEnabled, false);
  assert.equal((await call("POST", "/api/ask", { question: "What is coming?" })).status, 503);
});

test("Claude's reply is used only when it is complete", async () => {
  let reply, request;
  const client = { beta: { messages: { create: async (r) => { request = r; return reply; } } } };
  const read = createReader({ client, key: "sk-ant-x" });
  const question = { question: "q", earlier: [], here: null, today: TODAY, districts: [{ name: "Same", state: "S1" }, { name: "Same", state: "S2" }] };
  reply = { stop_reason: "end_turn", content: [{ type: "thinking" }, { type: "text", text: '{"kind":"unrelated"}' }] };
  assert.deepEqual(await read(question), { kind: "unrelated" });
  assert.match(request.system[0].text, /Same \(S1\); Same \(S2\)/);
  assert.match(request.messages[0].content, /Tuesday 2026-12-22/);
  assert.equal(request.fallbacks, "default");
  await createReader({ client, key: "sk-or-x" })(question); // OpenRouter does not accept these
  assert.ok(!("fallbacks" in request) && !("betas" in request));
  reply = { stop_reason: "refusal", content: [] };
  assert.deepEqual(await read(question), { kind: "unrelated" });
  for (const stop_reason of ["max_tokens", "schema_enforcement_failed"]) { reply = { stop_reason, content: [{ type: "text", text: '{"kind":' }] }; await assert.rejects(read(question)); }
});

test("a partner campaign that once followed HCM is its owner's again after an upgrade", (t) => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "calendar-")), "old.db");
  const before = openStore(file), org = before.createOrg("Partner"), entry = { name: "P", category: "Polio", start: "2027-03-01", end: "2027-03-04", status: "confirmed", source: "DHIS2", districts: ["D1"] };
  const { id } = before.addCampaign(org.id, { ...entry, start: "2027-06-01", end: "2027-06-04", microplan: "https://files.example.org/p" });
  before.run("CREATE TABLE hcm_requests (campaign_id TEXT PRIMARY KEY, reference TEXT, original TEXT)");
  before.run("INSERT INTO hcm_requests VALUES (?,?,?)", id, "CMP-1", JSON.stringify({ ...entry, orgId: org.id }));
  const after = openStore(file), [c] = after.campaigns();
  assert.deepEqual([c.id, c.start, c.status, c.source, "inHcm" in c], [id, "2027-03-01", "confirmed", "DHIS2", false]);
  assert.equal(after.microplans().get(id), "https://files.example.org/p");
  assert.equal(after.all("SELECT name FROM sqlite_master WHERE name = 'hcm_requests'").length, 0);
  assert.equal(openStore(file).campaigns().length, 1);
});

/* ---------- plans ---------- */
const HEAD = "name,category,districts,start_date,end_date\n";
test("sending a plan again moves campaigns instead of copying them", async (t) => {
  const { signedIn, store } = await start(t);
  const call = await signedIn("Child Health Trust"), before = store.campaigns().length;
  const send = async (rows, extra = {}) => (await call("POST", "/api/import", { csv: HEAD + rows, save: true, ...extra })).json;
  await send("Round,Polio,Sagara,2027-04-01,2027-04-03\nRound,Polio,Sagara,2027-08-01,2027-08-03\n");
  const preview = (await call("POST", "/api/import", { csv: `${HEAD}round,Polio,Sagara,2027-04-08,2027-04-10\n` })).json.rows[0];
  assert.deepEqual([preview.action, preview.was, preview.overlaps.some((o) => o.other.name === "Round")], ["update", { start: "2027-04-01", end: "2027-04-03" }, false]); // no clash with itself
  assert.equal((await send("Round,Polio,Sagara,2027-04-08,2027-04-10\nRound,Polio,Sagara,2027-08-01,2027-08-03\n")).updated, 1);
  assert.equal(store.campaigns().length, before + 2);
  // Far away is a new round, and so is one the owner calls new
  assert.equal((await send("Round,Polio,Sagara,2027-12-01,2027-12-03\n")).created, 1);
  const row = { name: "Round", category: "Polio", districts: ["DEMO_SAGARA"], start: "2027-04-20", end: "2027-04-21", asNew: true };
  assert.equal((await call("POST", "/api/import", { rows: [row], save: true })).json.created, 1);
  // One added by hand is found too, and keeps what the file does not say
  await call("POST", "/api/campaigns", { ...CAMPAIGN, name: "By hand", status: "confirmed", source: "DHIS2" });
  assert.equal((await send("By hand,Polio,Sagara,2027-03-02,2027-03-05\n")).updated, 1);
  assert.deepEqual((({ status, source, start }) => ({ status, source, start }))(store.campaigns().find((x) => x.name === "By hand")), { status: "confirmed", source: "DHIS2", start: "2027-03-02" });
  // Different references say these are two campaigns, whatever their names
  const named = (ref, day) => `reference,${HEAD}${ref},Twin,Polio,Sagara,2027-06-${day},2027-06-${day}\n`;
  await call("POST", "/api/import", { csv: named("A", "01"), save: true });
  assert.equal((await call("POST", "/api/import", { csv: named("B", "05"), save: true })).json.created, 1);
});

test("a table shows whether its dates are month first, and accepts months by name", () => {
  const find = districtFinder(districts), dates = (...rows) => readCampaignCsv(HEAD + rows.map(([a, b], i) => `n${i},Polio,Ashwati,${a},${b}`).join("\n"), find).rows.map((r) => r.value?.start);
  assert.deepEqual(dates(["02/03/2027", "02/04/2027"]), ["2027-03-02"]);
  assert.deepEqual(dates(["02/03/2027", "02/15/2027"], ["02/20/2027", "02/22/2027"]), ["2027-02-03", "2027-02-20"]);
  assert.deepEqual(dates(["22/01/2027", "23/01/2027"], ["01/22/2027", "01/23/2027"]), ["2027-01-22", undefined]);
  assert.deepEqual(["1-Feb-27", "1 February 2027", "31-Feb-27", "1-Foo-27", 5].map(readDate), ["2027-02-01", "2027-02-01", null, null, null]);
  assert.deepEqual(readCampaignCsv(`${HEAD}n,Polio,"Ashwati, Belur, North",2027-01-01,2027-01-02`, find).rows[0].errors, ["Unknown district: Belur, North"]);
  assert.deepEqual(readCampaignCsv(`${HEAD}n,Polio,"Belur, North;Ashwati",2027-01-01,2027-01-02`, find).rows[0].value.districts, ["D2", "D1"]);
});

/** A zip as Excel and Word write it. */
const zip = (files) => {
  const parts = [], index = [];
  let at = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const raw = Buffer.from(text), data = i % 2 ? raw : deflateRawSync(raw), title = Buffer.from(name), local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(i % 2 ? 0 : 8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, title, data); index.push(entry, title); at += 30 + title.length + data.length;
  });
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...index, end]);
};
const excel = (rows, more = "") => zip({
  "xl/workbook.xml": '<workbook><sheets><sheet name="Old" state="hidden" r:id="rId2"/><sheet name="Plan" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
  "xl/styles.xml": '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[Red]dd&quot;-&quot;mmm"/><numFmt numFmtId="165" formatCode="0&quot; days&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="14"/></cellXfs></styleSheet>',
  "xl/sharedStrings.xml": "<sst><si><t>name</t></si><si><r><t>Vit</t></r><r><t xml:space=\"preserve\"> A &amp; B</t></r><rPh><t>x</t></rPh></si><si/></sst>",
  "xl/worksheets/sheet1.xml": `<x:worksheet><x:sheetData>${rows}</x:sheetData>${more}</x:worksheet>`,
  "xl/worksheets/sheet2.xml": '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
});

test("a broken file cannot keep the server busy", () => {
  const began = Date.now(), n = 400000;
  for (const junk of ["<row>", "<row ", '<row r="1"><c>', "<rPh>", "<<", "<mergeCells><mergeCell "]) {
    readUpload(excel(junk.repeat(n)));
    readUpload(zip({ "word/document.xml": junk.repeat(n) + "<del>".repeat(1000) }));
  }
  assert.ok(Date.now() - began < 5000, `${Date.now() - began} ms`);
});

test("Excel and Word files are read without extra libraries", () => {
  const { sheets } = readUpload(excel('<x:row r="1"><x:c r="A1" t="s"><x:v>1</x:v></x:c><x:c r="C1" s="1"><x:v>46419</x:v></x:c><x:c r="D1" s="2"><x:v>5</x:v></x:c><x:c r="E1" s="3"><x:v>46419.5</x:v></x:c></x:row><x:row r="2"/><x:row r="3"><x:c r="B3" t="inlineStr"><x:is><x:t>two</x:t></x:is></x:c></x:row>', '<x:mergeCells><x:mergeCell ref="A1:A3"/></x:mergeCells>'));
  assert.deepEqual(sheets, [{ name: "Plan", rows: [["Vit A & B", "", "2027-02-01", "5", "2027-02-01"], ["Vit A & B"], ["Vit A & B", "two"]] }]);
  assert.match(readUpload(zip({ "word/document.xml": "<w:document><w:p><w:r><w:t>Plan &#233;</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>Polio</w:t></w:p></w:tc><w:tc><w:p><w:t>May</w:t></w:p></w:tc></w:tr></w:tbl></w:document>" })).text, /^Plan é\nPolio \| May/);
  assert.ok(readUpload(Buffer.from("%PDF-1.7")).pdf);
  assert.equal(readUpload(Buffer.from([0xe9, 0x74])).text, "ét"); // an older CSV
  for (const bad of [Buffer.alloc(0), Buffer.from([1, 0, 2]), Buffer.from("PK\u0003\u0004 broken archive, no end"), zip({ "a.txt": "x" }), zip({ "xl/workbook.xml": "x".repeat(31 * 1024 * 1024) })]) assert.throws(() => readUpload(bad), { constructor: (() => { try { readUpload(Buffer.alloc(0)); } catch (e) { return e.constructor; } })() });
});

const FOUND = { quote: "Vitamin A in Sagara 11-15 March", name: "Vitamin A, Sagara", category: "Vitamin A", start: "2027-03-11", end: "2027-03-15", districts: ["Sagara"], status: "planned", organiser: null, worked_out: [] };
const upload = (text) => Buffer.from(text).toString("base64");
test("a plan is read before signing in, checked by a person, and published after joining", async (t) => {
  const seen = [];
  let answer = { more: false, campaigns: [FOUND, { ...FOUND, quote: "words that are not in the plan", name: "Deworming", category: "Deworming", start: "2027-03-18", end: null, districts: ["Sagara", "Atlantis"], worked_out: ["start"] }, { ...FOUND, name: "Old", start: "2026-01-01", end: "2026-01-02" }] };
  const { client, store } = await start(t, { readPlan: async (p) => { seen.push(p); if (answer instanceof Error) throw answer; return answer; } });
  const call = client(), before = store.campaigns().length;
  assert.equal((await call("GET", "/api/bootstrap")).json.planEnabled, true);
  const read = (await call("POST", "/api/import/read", { file: upload("Hello,\n vitamin a in  Sagara 11-15 March, deworming the week after") })).json;
  assert.equal(read.by, "ai");
  assert.equal(read.rows[0].quote, FOUND.quote); // spacing and capitals do not matter
  assert.equal(read.rows[1].quote, "");
  assert.deepEqual(read.rows[1].errors, ["End date is missing", "Unknown district: Atlantis"]);
  assert.deepEqual([read.rows[1].entry.start, read.rows[1].entry.districts, read.rows[1].unknown, read.rows[1].worked], ["2027-03-18", ["DEMO_SAGARA"], ["Atlantis"], ["start"]]);
  assert.equal(read.rows[2].over, true);
  assert.equal(store.campaigns().length, before);
  assert.ok(!JSON.stringify(store.all("SELECT * FROM events")).includes("Sagara")); // the plan is not kept
  // The person fills in what was missing, and sees how the campaigns in the plan meet each other
  const rows = read.rows.map((r) => ({ ...r.entry })); rows[1].end = "2027-03-19"; rows[2].skip = true;
  const checked = (await call("POST", "/api/import", { rows })).json;
  assert.deepEqual(checked.rows.slice(0, 2).map((r) => r.overlaps.map((o) => [o.type, o.other.org])), [[["combine", "in this plan"]], [["combine", "in this plan"]]]);
  assert.equal((await call("POST", "/api/import", { rows, save: true })).status, 401);
  await call("POST", "/api/join", { name: "Village Health Forum", email: "forum@example.org", password: "river stones 9" });
  assert.equal((await call("POST", "/api/import", { rows, save: true })).json.created, 2);
  assert.ok(store.campaigns().filter((x) => x.org === "Village Health Forum").every((x) => x.source === "Imported plan"));
  // Our template is read without the AI, also from Excel
  const cells = [["name", "category", "districts", "start_date", "end_date"], ["Nets", "Bednet distribution", "Sagara", "2027-05-01", "2027-05-02"]];
  const file = excel(cells.map((r, i) => `<row r="${i + 1}">${r.map((v) => `<c t="inlineStr"><is><t>${v}</t></is></c>`).join("")}</row>`).join("")).toString("base64");
  assert.deepEqual((({ by, valid }) => ({ by, valid }))((await call("POST", "/api/import/read", { file })).json), { by: "template", valid: 1 });
  assert.equal(seen.length, 1);
  const log = console.error; console.error = () => {};
  t.after(() => { console.error = log; });
  answer = new Error("secret detail");
  const failed = await call("POST", "/api/import/read", { file: upload("A plan") });
  assert.equal(failed.status, 502);
  assert.doesNotMatch(failed.text, /secret/);
  assert.equal((await call("POST", "/api/import/read", { file: upload(" ") })).status, 400);
  assert.equal((await call("POST", "/api/import/read", { file: upload("x".repeat(60001)) })).status, 413);
  for (let i = 0; i < 6; i++) await call("POST", "/api/import/read", { file: upload("A plan") });
  assert.equal((await call("POST", "/api/import/read", { file: upload("A plan") })).status, 429);
  assert.equal((await call("POST", "/api/import/read", { file })).status, 200); // the template has no limit
});

test("without an AI key, only the template can be read", async (t) => {
  const call = (await start(t)).client();
  assert.equal((await call("GET", "/api/bootstrap")).json.planEnabled, false);
  assert.equal((await call("POST", "/api/import/read", { file: upload("Polio in Sagara in May") })).status, 503);
  assert.equal((await call("POST", "/api/import/read", { file: upload(`${HEAD}Nets,Polio,Sagara,2027-05-01,2027-05-02`) })).json.valid, 1);
  assert.equal((await call("POST", "/api/import", { rows: [null] })).status, 400);
});

test("a table with its own column names is read without the AI, once the columns are checked", async (t) => {
  const { client, store } = await start(t), call = client(), read = (body) => call("POST", "/api/import/read", body);
  const plan = "Plan for 2027;;;;\nActivity;Programme;Location;From;To\nNets round 1;Bednet distribution;Sagara, Atlantis;07/06/2027;11/06/2027\nTotal;;;;\nPolio day;Polio;Sagara;13/09/2027;14/09/2027";
  const { by, tables: [table] } = (await read({ file: upload(plan) })).json;
  assert.equal(by, "table");
  assert.deepEqual(table.guess, { name: 0, category: 1, districts: 2, start: 3, end: 4 });
  assert.deepEqual(table.columns.map((c) => c.sample), ["Nets round 1", "Bednet distribution", "Sagara, Atlantis", "07/06/2027", "11/06/2027"]);
  const { json } = await read({ file: upload(plan), columns: { sheet: 0, ...table.guess } });
  assert.deepEqual(json.rows.map((r) => [r.line, r.entry.name, r.entry.start, r.entry.end, r.unknown]), [[3, "Nets round 1", "2027-06-07", "2027-06-11", ["Atlantis"]], [5, "Polio day", "2027-09-13", "2027-09-14", []]]);
  const noType = (await read({ file: upload(plan), columns: { sheet: 0, ...table.guess, category: null } })).json;
  assert.deepEqual(noType.rows[1].errors, ["Category is missing"]);
  for (const columns of [{}, { sheet: 0, ...table.guess, start: 99 }, { sheet: 7, ...table.guess }, { sheet: 0, ...table.guess, name: null }]) assert.equal((await read({ file: upload(plan), columns })).status, 400);
  // Dates are found by what is in the column, and a type is not taken for a name
  const other = (await read({ file: upload("Campaign type,Campaign,District name,When,Closing\nPolio,Day one,Sagara,2027-06-01,2027-06-02") })).json.tables[0];
  assert.deepEqual(other.guess, { name: 1, category: 0, districts: 2, start: 3, end: 4 });
  // A clash comes with dates that are free
  const c = store.campaigns().find((x) => x.start > new Date().toISOString().slice(0, 10) && x.status !== "cancelled");
  const [row] = (await call("POST", "/api/import", { rows: [{ name: "Same again", category: c.category, districts: c.districts, start: c.start, end: c.end }] })).json.rows;
  assert.equal(row.overlaps[0].type, "clash");
  assert.deepEqual((await call("POST", "/api/import", { rows: [{ ...row.entry, ...row.suggestion }] })).json.rows[0].overlaps, []);
});

test("a plan goes to Claude as material, and only a complete list is used", async () => {
  let reply = { stop_reason: "end_turn", content: [{ type: "text", text: '{"campaigns":[],"more":false}' }] }, request, tokens = 10;
  const client = { beta: { messages: { create: async (r) => { request = r; return reply; }, countTokens: async () => ({ input_tokens: tokens }) } } };
  const read = createPlanReader({ client, key: "sk-ant-x" }), plan = { today: TODAY, districts: [{ name: "Same", state: "S1" }, { name: "Same", state: "S2" }] };
  assert.deepEqual(await read({ ...plan, text: "Polio" }), { campaigns: [], more: false });
  assert.match(request.system[0].text, /S1: Same \(S1\)\nS2: Same \(S2\)/);
  assert.match(request.messages[0].content[0].text, /^<plan>\nPolio/);
  await read({ ...plan, pdf: Buffer.from("%PDF") });
  assert.equal(request.messages[0].content[0].source.media_type, "application/pdf");
  tokens = 60001;
  await assert.rejects(read({ ...plan, pdf: Buffer.from("%PDF") }), /too long/);
  await assert.rejects(createPlanReader({ client, key: "sk-or-x" })({ ...plan, pdf: Buffer.from("%PDF") }), /Save your plan as Word/);
  for (const stop_reason of ["max_tokens", "refusal", "schema_enforcement_failed"]) { reply = { ...reply, stop_reason }; await assert.rejects(read({ ...plan, text: "x" })); }
});

/** Answers like HCM's project service, for two launched campaigns that share a worker and a store. */
const projectHcm = async (t, { refuse = [], old = false } = {}) => {
  const asked = [];
  const day = (d, end) => Date.parse(`${d}T${end ? "18:29:59" : "00:00:00"}Z`) - (end ? 0 : 19800000);
  const project = (id, referenceID, boundary, parent, more = {}) => ({ id, referenceID, address: { boundary }, projectHierarchy: parent ? `${parent}.${id}` : id, startDate: day("2026-12-19"), endDate: day("2026-12-23", true), targets: [], ...more });
  const projects = [
    project("s1", "CMP-A", "ST"), project("a1", "CMP-A", "D1", "s1", { targets: [{ beneficiaryType: "HOUSEHOLD", targetNo: 40000 }] }), project("a2", "CMP-A", "W1", "s1.a1", { targets: [{ beneficiaryType: "HOUSEHOLD", targetNo: 9000 }] }),
    project("b1", "CMP-B", "D1", "", { startDate: day("2027-01-05"), targets: [{ beneficiaryType: "INDIVIDUAL", targetNo: 25000 }] }),
  ];
  const staff = [["s1", "boss"], ["a2", "u1"], ["a2", "u2"], ["b1", "u2"], ["b1", "u3"]], stores = [["a1", "F1"], ["b1", "F1"], ["b1", "F2"]];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const [path] = req.url.split("?"), reply = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (path === "/user/oauth/token") return reply(200, { access_token: "t", UserRequest: {} });
    const body = JSON.parse(raw);
    asked.push([path, body]);
    if (refuse.some((x) => path.includes(x))) return reply(403, {});
    if (path.includes("boundary-relationships")) return reply(200, { TenantBoundary: [{ boundary: [{ code: "D1", boundaryType: "LGA" }] }] });
    if (path.includes("localization")) return reply(200, {});
    if (path.includes("project-type/search")) return old && Object.keys(body.CampaignDetails).some((k) => /^(isOverride|includeB)/.test(k)) ? reply(400, {}) : reply(200, { CampaignDetails: [{ campaignNumber: "CMP-A", campaignName: "A" }] });
    if (path === "/health-project/v1/_search") return reply(200, { Project: projects.filter((p) => p.referenceID === body.Projects[0].referenceID) });
    if (path.includes("/staff/")) return reply(200, { ProjectStaff: staff.filter(([p]) => body.ProjectStaff.projectId.includes(p)).map(([projectId, userId]) => ({ projectId, userId })) });
    if (path === "/facility/v1/_search") return reply(200, { Facilities: body.Facility.id.map((id) => ({ id, name: `Store ${id}` })) });
    if (path.includes("/facility/")) return reply(200, { ProjectFacilities: stores.filter(([p]) => body.ProjectFacility.projectId.includes(p)).map(([projectId, facilityId]) => ({ projectId, facilityId })) });
    return reply(200, { Tasks: [], TotalCount: body.Task.status === "ADMINISTRATION_SUCCESS" ? 12000 : 0 });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { asked, settings: { baseUrl: `http://127.0.0.1:${server.address().port}`, tenantId: "t", username: "u", password: "p", hierarchyType: "ADMIN", districtLevel: "LGA", projectPath: "health-project" } };
};
const LAUNCHED = [{ reference: "CMP-A", start: "2026-12-19", end: "2026-12-23", districts: ["D1"], beneficiaryType: "HOUSEHOLD" }, { reference: "CMP-B", start: "2027-01-01", end: "2026-12-23", districts: ["D1"] }];

test("HCM says how many people, which stores and how many workers two campaigns share, without naming anyone", async (t) => {
  const { settings } = await projectHcm(t);
  const facts = await fetchFacts(LAUNCHED, { today: TODAY, timeZone: "Asia/Kolkata", hcm: settings });
  const [a, b] = facts.details.map((d) => d.detail);
  assert.deepEqual(a.targets, { D1: { HOUSEHOLD: 40000 } }); // villages are already inside the district's number
  assert.deepEqual(b.dates, { D1: ["2027-01-05", "2026-12-23"] });
  assert.deepEqual([a.progress.D1.done, a.progress.D1.target], [12000, 40000]);
  assert.equal(b.progress.D1, undefined); // not running
  assert.deepEqual(facts.pairs, [{ a: "CMP-A", b: "CMP-B", staff: 1, stores: ["Store F1"], storeCount: 1 }]);
  assert.doesNotMatch(JSON.stringify(facts), /"u2"|boss/);
});

test("a part of HCM that this user may not read is left out, and is not asked again and again", async (t) => {
  const { settings, asked } = await projectHcm(t, { refuse: ["/staff/", "/task/"] });
  const facts = await fetchFacts(LAUNCHED, { today: TODAY, timeZone: "Asia/Kolkata", hcm: settings, log: () => {} });
  assert.deepEqual([facts.pairs[0].staff, facts.pairs[0].stores, facts.details[0].detail.targets.D1.HOUSEHOLD], [0, ["Store F1"], 40000]);
  assert.equal(asked.filter(([p]) => p.includes("/staff/")).length, 1);
  const closed = await projectHcm(t, { refuse: ["/health-project/"] });
  assert.equal(await fetchFacts(LAUNCHED, { today: TODAY, timeZone: "Asia/Kolkata", hcm: closed.settings, log: () => {} }), null);
});

test("dates changed after launch are asked for, and an older HCM that refuses the question still works", async (t) => {
  const now = await projectHcm(t), old = await projectHcm(t, { old: true });
  const searches = (h) => h.asked.filter(([p]) => p.includes("project-type")).map(([, b]) => Boolean(b.CampaignDetails.isOverrideDatesFromProject));
  assert.equal((await fetchHcm(now.settings)).campaigns.length, 1);
  assert.deepEqual(searches(now), [true]);
  assert.equal((await fetchHcm(old.settings)).campaigns.length, 1);
  assert.deepEqual(searches(old), [true, true, false]);
});

test("a campaign is late only when it is halfway and well behind", () => {
  const p = (done, today) => progressOf({ done, target: 100, start: "2027-01-01", end: "2027-01-10", today });
  assert.deepEqual(p(40, "2027-01-08"), { percent: 40, daysLeft: 2, late: true });
  assert.equal(p(70, "2027-01-08").late, false);
  assert.equal(p(5, "2027-01-03").late, false); // too early to say
  assert.equal(p(130, "2027-01-10").percent, 100);
});

test("everyone sees how many people; shared workers and progress are for the people involved", async (t) => {
  const { store, client, signedIn } = await start(t);
  const hcm = store.systemOrg("HCM");
  const make = (reference, category) => store.saveCampaign(hcm.id, { reference, name: reference, category, start: "2026-12-18", end: "2026-12-23", status: "confirmed", source: "HCM", districts: ["DEMO_SAGARA"] }).id;
  const a = make("CMP-A", "Polio"), b = make("CMP-B", "HPV vaccination");
  store.saveFacts({ details: [{ reference: "CMP-A", detail: { targets: { DEMO_SAGARA: { HOUSEHOLD: 40000 } }, dates: {}, progress: { DEMO_SAGARA: { done: 10, target: 100, start: "2026-12-18", end: "2026-12-23" } } } }], pairs: [{ a: "CMP-A", b: "CMP-B", staff: 12, stores: ["Sagara store"], storeCount: 1 }] });
  const look = async (call) => [(await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === a), (await call("GET", "/api/overlaps")).json.overlaps.find((o) => [o.a, o.b].includes(a) && [o.a, o.b].includes(b))];
  const [open, openPair] = await look(client()), [full, fullPair] = await look(await signedIn("State Coordination Cell")), [, other] = await look(await signedIn("Malaria Relief Network"));
  assert.deepEqual([open.targets.DEMO_SAGARA.HOUSEHOLD, open.progress, openPair.shared, other.shared], [40000, undefined, undefined, undefined]);
  assert.equal(full.progress[0].late, true);
  assert.deepEqual(fullPair.shared, { staff: 12, stores: ["Sagara store"], storeCount: 1 });
});

test("untangling moves few campaigns, to dates that clash with nothing, and leaves fixed ones alone", () => {
  const list = [c("hub", "2027-01-10", "2027-01-12"), c("x", "2027-01-05", "2027-01-08"), c("y", "2027-01-14", "2027-01-16", "HPV vaccination"), c("far", "2027-03-01", "2027-03-02")];
  const run = (more = {}, all = list) => untangle(all, { month: "2027-01", today: TODAY, windowDays: 7, ...more });
  const r = run();
  assert.deepEqual([r.before, r.after, r.moves.length, r.moves[0].id], [3, 0, 2, r.moves[0].id]);
  const moved = list.map((x) => ({ ...x, ...(r.moves.find((m) => m.id === x.id) || {}) }));
  assert.equal(findOverlaps(moved, 7).filter((o) => o.type === "clash").length, 0);
  assert.ok(r.moves.every((m) => m.start > TODAY));
  assert.ok(!run({ fixed: new Set(["x"]) }).moves.some((m) => m.id === "x"));
  assert.deepEqual(run({ fixed: new Set(["hub", "x", "y"]) }).moves, []);
  assert.equal(run({ settled: new Set(["hub|x", "hub|y", "x|y"]) }).before, 0);
  assert.equal(run({ district: "D2" }).before, 0);
  const two = [c("sure", "2027-01-10", "2027-01-12", "Polio", ["D1"], { status: "confirmed" }), c("maybe", "2027-01-10", "2027-01-12")];
  assert.equal(run({}, two).moves[0].id, "maybe"); // a confirmed campaign stays if the other can move
});

test("the suggestion counts only clashes that are still open, and saves nothing", async (t) => {
  const { client, store } = await start(t);
  const before = JSON.stringify(store.campaigns());
  const r = (await client()("GET", "/api/untangle")).json;
  assert.ok(r.months.includes(r.month) && r.before > 0 && r.after < r.before);
  assert.equal(JSON.stringify(store.campaigns()), before);
  assert.equal((await client()("GET", "/api/untangle?month=soon")).status, 400);
});

test("a district without a free week is found; a clear week breaks the stretch", () => {
  const list = [c("a", "2027-01-01", "2027-01-05"), c("b", "2027-01-10", "2027-01-14"), c("d", "2027-01-20", "2027-02-01")];
  assert.deepEqual(busyStretches(list).map((r) => [r.start, r.end, r.campaigns.length]), [["2027-01-01", "2027-02-01", 3]]);
  assert.equal(busyStretches([...list.slice(0, 2), c("d", "2027-01-23", "2027-02-10")]).length, 0);
  assert.equal(busyStretches(list.map((x) => ({ ...x, status: "cancelled" }))).length, 0);
});

/** Posts a form the way a browser does from a page without scripts. */
const post = (base, path, fields) => fetch(base + path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) }).then(async (r) => ({ status: r.status, text: await r.text() }));
const linkIn = (mail, page) => new RegExp(`http://localhost(/${page}\\?token=\\S+)`).exec(mail.text)?.[1];

test("a partner confirms or moves its plans from the reminder email, and only its own", async (t) => {
  const { store, signedIn, inbox, notifier, base } = await start(t);
  const alliance = await signedIn("Immunisation Alliance");
  await alliance("POST", "/api/contact", { email: "alliance@example.org" });
  await alliance("POST", `${linkIn(inbox.at(-1), "subscription")}&action=confirm`);
  await notifier.run();
  const plan = store.campaigns().find((x) => x.name === "HPV school campaign"), other = store.campaigns().find((x) => x.org === "Child Health Trust");
  store.run("UPDATE campaigns SET updated = ? WHERE id = ?", Date.parse("2026-11-01"), plan.id);
  await notifier.run();
  const page = linkIn(inbox.at(-1), "plans"), now = () => store.campaigns().find((x) => x.id === plan.id);
  const seen = await fetch(base + page).then((r) => r.text());
  assert.match(seen, /HPV school campaign/);
  assert.ok(!seen.includes(other.id));
  assert.ok(now().updated < NOW); // opening it changes nothing
  assert.match((await post(base, page, { campaign: plan.id, action: "keep" })).text, /marked as checked today/);
  assert.ok(now().updated > Date.parse("2026-11-02"));
  assert.match((await post(base, page, { campaign: plan.id, action: "move", start: "2027-05-03", end: "2027-05-07" })).text, /now runs 3 May 2027 to 7 May 2027/);
  assert.deepEqual([now().start, now().end, now().districts], ["2027-05-03", "2027-05-07", plan.districts]);
  assert.match((await post(base, page, { campaign: plan.id, action: "move", start: "2027-05-03", end: "2027-05-01" })).text, /End date is before/);
  assert.match((await post(base, page, { campaign: other.id, action: "move", start: "2027-05-03", end: "2027-05-07" })).text, /can no longer be changed here/);
  store.run("UPDATE links SET expires = 1");
  assert.equal((await post(base, page, { campaign: plan.id, action: "keep" })).status, 404);
  assert.equal((await post(base, "/plans?token=wrong", { campaign: plan.id })).status, 404);
});

test("a district says that dates will not work; the planner answers or moves, and the district hears", async (t) => {
  const { store, signedIn, client, inbox, notifier, base } = await start(t);
  const trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  await trust("POST", "/api/contact", { email: "trust@example.org" });
  await trust("POST", `${linkIn(inbox.at(-1), "subscription")}&action=confirm`);
  const plan = { ...CAMPAIGN, name: "School round" }, { id } = (await trust("POST", "/api/campaigns", plan)).json;
  const officer = client();
  await officer("POST", "/api/subscriptions", { email: "officer@example.org", district: "DEMO_SAGARA" });
  const token = linkIn(inbox.at(-1), "subscription"), page = token.replace("subscription", "reply");
  assert.equal((await fetch(base + page)).status, 404); // not confirmed yet
  assert.match((await officer("POST", `${token}&action=confirm`)).text, /Tell the planners/);
  await notifier.run();
  assert.match((await post(base, page, { campaign: id, reason: "other", note: "" })).text, /Say what the reason is/);
  assert.match((await post(base, page, { campaign: id, reason: "school", note: "<b>Exams</b> until 20 March" })).text, /&#60;b&#62;Exams/);
  await notifier.run();
  assert.match(inbox.at(-1).subject, /the dates of School round will not work/);
  assert.match(inbox.at(-1).text, /someone who gets alerts for \S+ says: school exams or holidays/);
  assert.doesNotMatch(inbox.at(-1).text, /officer@/);
  const list = async () => (await client()("GET", "/api/replies")).json.replies;
  const [said] = await list();
  assert.deepEqual([said.campaign, said.reason, said.by], [id, "school", null]);
  assert.doesNotMatch(JSON.stringify(said), /officer|sub:/);
  assert.equal((await network("POST", "/api/replies/answer", { id: said.id, answer: "No" })).status, 403);
  assert.equal((await trust("POST", "/api/replies/answer", { id: said.id, answer: "" })).status, 400);
  assert.equal((await trust("POST", "/api/replies/answer", { id: said.id, answer: "We work after school hours" })).status, 200);
  await notifier.run();
  assert.ok(inbox.some((m) => m.to === "officer@example.org" && /School round keeps its dates.*We work after school hours/.test(m.text)));
  const count = inbox.length;
  await notifier.run();
  assert.equal(inbox.length, count); // each is told once
  assert.equal((await trust("POST", "/api/replies", { campaign: id, district: "DEMO_SAGARA", reason: "school" })).status, 400); // its own
  assert.equal((await client()("POST", "/api/replies", { campaign: id, district: "DEMO_SAGARA", reason: "school" })).status, 401);
  assert.equal((await network("POST", "/api/replies", { campaign: id, district: "DEMO_SAGARA", reason: "weather" })).status, 200);
  assert.equal((await list()).length, 2);
  await trust("PUT", `/api/campaigns/${id}`, { ...plan, start: "2027-04-01", end: "2027-04-04" });
  assert.equal((await list()).length, 0); // it was about the old dates
});

const did = (category, role = "Distributor", end = "2026-06-01") => ({ name: `Past ${category}`, category, role, start: end, end });
const worker = (id, district, ...work) => ({ id, name: id, district, work });
const DEWORMING = { id: "x", category: "Deworming", start: "2027-03-01", districts: ["home"] };

test("the same campaign type comes first, then similar work, and everyone else in the area is still listed", () => {
  const all = [worker("new", "home"), worker("nets", "home", did("Bednet distribution")), worker("store", "home", did("Deworming", "Warehouse manager")), worker("smc", "home", did("Seasonal malaria chemoprevention"), did("Bednet distribution", "Distributor", "2026-09-01")),
    worker("same-old", "home", did("Deworming", "Distributor", "2025-01-01")), worker("same", "home", did("Deworming")), worker("needle", "home", did("Measles-rubella")), worker("later", "home", did("Deworming", "Distributor", "2027-03-02")), worker("away", "far", did("Polio")), worker("away-nets", "far", did("Bednet distribution"))];
  const r = findWorkers(all, { campaign: DEWORMING }), ids = (l) => l.map((x) => `${x.id}:${x.fit}`);
  assert.deepEqual(ids(r.match), ["same:same", "same-old:same", "smc:similar"]);
  assert.deepEqual(ids(r.others), ["store:supplies", "needle:other", "nets:other", "later:none", "new:none"]); // a storekeeper gave no medicine, and work still ahead is not experience
  assert.deepEqual([ids(r.nearby), ids(r.further)], [[], ["away:similar"]]);
  const smc = r.match[2];
  assert.deepEqual([smc.because.category, smc.past, "work" in smc], ["Seasonal malaria chemoprevention", 2, false]); // the reason is the work that fits, not the latest
});

test("a new campaign type matches once its kind of work is known, and Other is never the same type", () => {
  const paracetamol = { ...DEWORMING, category: "Paracetamol" }, all = [worker("smc", "home", did("Seasonal malaria chemoprevention")), worker("other", "home", did("Other"))];
  assert.equal(findWorkers(all, { campaign: paracetamol }).match.length, 0);
  const chosen = new Map([["paracetamol", "oral"]]);
  assert.deepEqual(findWorkers(all, { campaign: paracetamol, kind: kindOf(paracetamol, chosen), chosen }).match.map((x) => x.id), ["smc"]);
  assert.equal(findWorkers([worker("p", "home", did("paracetamol"))], { campaign: DEWORMING, chosen }).match[0].fit, "similar");
  assert.equal(findWorkers(all, { campaign: { ...DEWORMING, category: "Other" } }).match.length, 0);
  assert.deepEqual([kindOf({ category: "constructor" }), kindOf({ category: "Polio" }, new Map([["polio", "items"]]))], [null, "oral"]);
});

/** A campaign that came from HCM, with the calendar's own district. */
const hcmRound = (store, extra = {}) => {
  const hcm = store.one("SELECT id FROM orgs WHERE role = 'system'").id;
  store.saveCampaign(hcm, { name: "HCM round", category: "Deworming", start: "2027-03-01", end: "2027-03-04", status: "planned", districts: ["DEMO_SAGARA"], source: "HCM", reference: "CMP-9", fromHcm: true, ...extra });
  return store.campaigns().find((x) => x.reference === "CMP-9").id;
};

test("only coordinators see workers, only for HCM campaigns, and a message is kept with the dates it was about", async (t) => {
  const { store, client, signedIn } = await start(t), id = hcmRound(store);
  const trust = await signedIn("Child Health Trust"), cell = await signedIn("State Coordination Cell");
  const tell = async (call, x = id) => (await call("GET", "/api/campaigns")).json.campaigns.find((c) => c.id === x).tell;
  const own = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, category: "Deworming" })).json.id;
  for (const path of ["find", "tell", "suggest"]) {
    assert.equal((await client()("POST", `/api/workers/${path}`, { campaign: id })).status, 401);
    for (const campaign of [id, own]) assert.equal((await trust("POST", `/api/workers/${path}`, { campaign })).status, 403);
    assert.equal((await cell("POST", `/api/workers/${path}`, { campaign: own })).status, 409);
  }
  assert.deepEqual([await tell(client()), await tell(trust), await tell(trust, own), await tell(cell, own), (await tell(cell)).count], [undefined, undefined, undefined, undefined, 0]);
  const found = (await cell("POST", "/api/workers/find", { campaign: id })).json;
  assert.equal(found.kind, "oral");
  assert.ok(found.match.length && found.match.every((w) => w.district === "DEMO_SAGARA" && ["same", "similar"].includes(w.fit)));
  assert.ok(found.further.length && [...found.nearby, ...found.further].every((w) => w.district !== "DEMO_SAGARA"));
  const workers = found.match.slice(0, 2).map((w) => w.id);
  for (const wrong of [{ workers: [], message: "Hi" }, { workers: ["nobody"], message: "Hi" }, { workers, message: " " }]) assert.equal((await cell("POST", "/api/workers/tell", { campaign: id, ...wrong })).status, 400);
  assert.equal((await cell("POST", "/api/workers/tell", { campaign: id, workers: [...workers, workers[0]], message: "You may be needed" })).json.count, workers.length);
  assert.deepEqual([(await tell(cell)).count, (await tell(cell)).outdated], [workers.length, 0]);
  hcmRound(store, { end: "2027-03-06" });
  assert.deepEqual([(await tell(cell)).count, (await tell(cell)).outdated], [0, workers.length]);
  assert.ok((await cell("POST", "/api/workers/find", { campaign: id })).json.match.find((w) => w.id === workers[0]).told.outdated);
  hcmRound(store, { status: "cancelled" });
  assert.equal((await cell("POST", "/api/workers/tell", { campaign: id, workers, message: "Hi" })).status, 409);
  const before = store.workers();
  seedWorkers(store, TODAY);
  assert.deepEqual(store.workers(), before);
});

test("the AI works out the kind of work once, from the type alone, and our own list wins", async (t) => {
  const asked = [];
  let answer = null;
  const { store, signedIn } = await start(t, { readKind: async (...sent) => { asked.push(sent); if (!answer) throw new Error("down"); return answer; } });
  const id = hcmRound(store, { category: "Albendazole round" }), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust");
  const post = (path) => cell("POST", `/api/workers/${path}`, { campaign: id }), find = async () => (await post("find")).json;
  assert.equal((await trust("POST", "/api/workers/suggest", { campaign: id })).status, 403);
  assert.deepEqual([(await find()).kind, (await find()).canSuggest, asked.length], [null, true, 0]);
  assert.equal((await post("suggest")).status, 502);
  const without = await find();
  assert.ok(without.canSuggest && !without.match.length && without.others.length); // a failure is not kept, and everyone in the area is still listed
  answer = { kind: "oral" };
  await post("suggest"); await post("suggest");
  assert.deepEqual(asked, [["Albendazole round"], ["Albendazole round"]]); // the failure and one answer
  const found = await find();
  assert.deepEqual([found.kind, found.canSuggest], ["oral", false]);
  assert.ok(found.match.length && found.match.every((w) => w.fit === "similar"));
  for (const [category, reply] of [["Td booster", { kind: "juggling" }], ["House spraying", { kind: null }]]) {
    hcmRound(store, { category }); answer = reply;
    await post("suggest");
    assert.deepEqual([(await find()).kind, (await find()).canSuggest], [null, false]);
  }
  store.saveWorkKind("polio", "items");
  for (const [category, kind] of [["Other", null], ["Polio", "oral"]]) {
    hcmRound(store, { category });
    const n = asked.length, before = await find();
    await post("suggest");
    assert.deepEqual([before.kind, before.canSuggest, asked.length], [kind, false, n]);
  }

  let sent, reply = { stop_reason: "end_turn", content: [{ type: "text", text: '{"kind":"oral"}' }] };
  const reader = createKindReader({ client: { beta: { messages: { create: async (r) => { sent = r; return reply; } } } }, key: "sk-ant-x" });
  assert.equal((await reader("Paracetamol")).kind, "oral");
  assert.equal(sent.messages[0].content, '{"campaign_type":"Paracetamol"}');
  reply = { stop_reason: "refusal", content: [] };
  await assert.rejects(reader("Paracetamol"));
});

test("workers with an email address get the message, and nobody sees the address", async (t) => {
  const { store, inbox, signedIn } = await start(t), id = hcmRound(store), cell = await signedIn("State Coordination Cell");
  const find = async () => (await cell("POST", "/api/workers/find", { campaign: id })).json, found = await find(), first = found.match[0], second = found.others[0];
  store.run("UPDATE workers SET email = 'worker@example.org' WHERE id = ?", first.id);
  const tell = async () => (await cell("POST", "/api/workers/tell", { campaign: id, workers: [first.id, second.id], message: "Please come on Monday" })).json;
  assert.deepEqual(await tell(), { count: 2, emailed: 1, failed: 0 });
  const mail = inbox.filter((m) => m.to === "worker@example.org");
  assert.equal(mail.length, 1);
  assert.equal(mail[0].subject, `${first.name}, a message about HCM round`);
  assert.match(mail[0].text, /Please come on Monday[\s\S]*HCM round[\s\S]*Sagara/);
  const after = await find(), of = (w) => [...after.match, ...after.others].find((x) => x.id === w.id).told.emailed;
  assert.deepEqual([of(first), of(second), JSON.stringify(after).includes("worker@example.org")], [true, false, false]);
  inbox.push = () => { throw new Error("mail server down"); };
  assert.deepEqual(await tell(), { count: 2, emailed: 0, failed: 1 });
  delete inbox.push;
  const quiet = await start(t, { mail: false }), other = hcmRound(quiet.store), call = await quiet.signedIn("State Coordination Cell");
  quiet.store.run("UPDATE workers SET email = 'worker@example.org'");
  assert.deepEqual((await call("POST", "/api/workers/tell", { campaign: other, workers: [first.id], message: "Hi" })).json, { count: 1, emailed: 0, failed: 0 });
});

test("workers from other districts are listed nearest first, within a limit the person can change", async (t) => {
  const place = (code, lat, lng, state = "S1") => ({ code, name: code, state, lat, lng });
  const places = [place("home", 15, 76), place("near", 15, 76.5), place("mid", 15, 77.5), place("same", null, null), place("other", null, null, "S2")];
  assert.ok(Math.abs(kmBetween(places[0], places[1]) - 53.7) < 0.5);
  const w = (id, district, end = "2026-01-01") => worker(id, district, did("Polio", "Distributor", end));
  const all = [w("o", "other", "2026-12-01"), w("m", "mid", "2026-11-01"), w("s", "same"), w("n1", "near"), w("n2", "near", "2026-05-01")];
  const find = ({ districts = ["home"], ...options } = {}) => { const r = findWorkers(all, { campaign: { ...DEWORMING, districts }, places, ...options }); return [r.nearby.map((x) => x.id), r.further.map((x) => x.id)]; };
  assert.deepEqual(find(), [["n2", "n1"], ["m", "s", "o"]]); // no map point: same state first, never called nearby
  assert.deepEqual(find({ within: 200 }), [["n2", "n1", "m"], ["s", "o"]]);
  assert.deepEqual(find({ within: 50 }), [[], ["n2", "n1", "m", "s", "o"]]);
  assert.deepEqual(find({ districts: ["home", "mid"], within: 50 }), [[], ["n2", "n1", "s", "o"]]);
  assert.deepEqual(find({ places: places.map((p) => ({ ...p, lat: null, lng: null })) })[0], []);
  const same = worker("same-type", "mid", did("Deworming"));
  assert.deepEqual(findWorkers([...all, same], { campaign: DEWORMING, places, within: 200 }).nearby.map((x) => x.id), ["same-type", "n2", "n1", "m"]); // the same type first, then the nearest

  const { store, signedIn } = await start(t), cell = await signedIn("State Coordination Cell"), id = hcmRound(store);
  const ask = async (within) => (await cell("POST", "/api/workers/find", { campaign: id, within })).json;
  store.districts().forEach((d, i) => store.placeDistrict(d.code, 15, 76 + i));
  assert.deepEqual([(await ask()).within, (await ask(200)).within, (await ask(7)).within], [100, 200, 100]);
  assert.ok((await ask(200)).nearby.every((x) => x.km <= 200));
  store.saveDistricts(store.districts().map(({ code, name, state }) => ({ code, name, state })));
  assert.equal(store.districts()[1].lat, 15); // reading HCM again keeps the map points
});

const idOf = (store, name) => store.one("SELECT id FROM orgs WHERE name = ?", name).id;
/** An organisation that already gets alerts. */
const alertsFor = (store, name) => store.run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES (?,?,?,?,1)", `s-${name}`, "org@example.org", `org:${idOf(store, name)}`, `t-${name}`);

test("an owner's own reference number is not public", async (t) => {
  const { client, signedIn } = await start(t), trust = await signedIn("Child Health Trust");
  const { id } = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, reference: "INTERNAL-7" })).json;
  const seen = async (call) => (await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === id).reference;
  assert.equal(await seen(client()), undefined);
  assert.equal(await seen(await signedIn("Malaria Relief Network")), undefined);
  assert.equal(await seen(trust), "INTERNAL-7");
  assert.equal(await seen(await signedIn("State Coordination Cell")), "INTERNAL-7");
  assert.doesNotMatch((await client()("GET", "/calendar.ics")).text, /INTERNAL-7/);
});

test("a partner's campaign waits for nobody, and a coordinator may ask for a change", async (t) => {
  const { client, signedIn, store, notifier, inbox } = await start(t), trust = await signedIn("Child Health Trust"), cell = await signedIn("State Coordination Cell"), other = await signedIn("Malaria Relief Network"), guest = client();
  const { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json, path = `/api/campaigns/${id}/request`;
  const seen = async (call) => (await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === id), state = async (call) => (await seen(call)).request;
  const ask = { reason: "School exams that week", start: CAMPAIGN.start, end: CAMPAIGN.end };
  assert.equal(await state(trust), undefined);
  assert.equal((await seen(cell)).canAsk, true);
  assert.equal((await seen(trust)).canAsk, undefined);
  assert.equal((await guest("POST", path, ask)).status, 401);
  assert.equal((await trust("POST", path, ask)).status, 403);
  assert.equal((await cell("POST", path, { ...ask, reason: " " })).status, 400);
  assert.equal((await cell("POST", path, { ...ask, start: "2027-02-01" })).status, 409); // about other dates
  assert.equal((await cell("POST", `${path}/close`, {})).status, 409); // nothing to close
  const hcm = store.campaigns().find((x) => x.source === "HCM");
  assert.equal((await cell("POST", `/api/campaigns/${hcm.id}/request`, { ...ask, start: hcm.start, end: hcm.end })).status, 409);
  alertsFor(store, "Child Health Trust"); alertsFor(store, "State Coordination Cell");
  await notifier.run();
  assert.ok(inbox.every((m) => !/WAITING FOR YOUR ANSWER/.test(m.text)));
  inbox.length = 0;

  assert.equal((await cell("POST", path, ask)).status, 200);
  await notifier.run();
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].subject, /State Coordination Cell asks you to change New round/);
  assert.match(inbox[0].text, /School exams that week[^]*say why they stay/);
  const asked = await state(trust);
  assert.deepEqual([asked.state, asked.reason], ["asked", "School exams that week"]);
  for (const call of [guest, other]) assert.equal(await state(call), undefined); // not for everyone

  // The owner keeps the dates, with a reason
  const reply = { reason: "The vaccine arrives on 8 March", at: asked.at };
  assert.equal((await cell("POST", `${path}/reply`, reply)).status, 403);
  assert.equal((await trust("POST", `${path}/reply`, { ...reply, reason: "" })).status, 400);
  assert.equal((await trust("POST", `${path}/reply`, { ...reply, at: 1 })).status, 409); // an older request
  inbox.length = 0;
  assert.equal((await trust("POST", `${path}/reply`, reply)).status, 200);
  assert.deepEqual([(await state(cell)).state, (await state(cell)).reply], ["kept", reply.reason]);
  assert.equal((await seen(guest)).start, CAMPAIGN.start);
  await notifier.run();
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].subject, /Child Health Trust keeps the dates of New round/);
  assert.match(inbox[0].text, /The vaccine arrives on 8 March/);
  assert.equal(await notifier.run(), 0);

  // The owner changes the dates after all
  inbox.length = 0;
  await trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, start: "2027-03-10", end: "2027-03-12" });
  assert.equal((await state(cell)).state, "changed");
  assert.equal((await trust("POST", `${path}/reply`, reply)).status, 409);
  await notifier.run();
  assert.ok(inbox.some((m) => /Child Health Trust changed New round/.test(m.subject)));
  assert.equal((await trust("POST", `${path}/close`, {})).status, 403);
  assert.equal((await cell("POST", `${path}/close`, {})).status, 200);
  assert.equal(await state(cell), undefined);
});

test("an old accepted plan is no longer shown as anything", async (t) => {
  const { signedIn, store } = await start(t), trust = await signedIn("Child Health Trust");
  const { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json;
  store.run("INSERT INTO plan_answers (campaign_id, answer, reason, by, at, basis) VALUES (?,'accepted','','State Coordination Cell',1,'x')", id);
  assert.equal((await trust("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === id).request, undefined);
});

test("an organisation hears when a campaign near its own moves or is cancelled", async (t) => {
  const { signedIn, store, notifier, inbox } = await start(t), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  const mine = { ...CAMPAIGN, name: "Ours", start: "2027-08-01", end: "2027-08-04" }, theirs = { ...CAMPAIGN, name: "Theirs", category: "Bednet distribution", start: "2027-08-03", end: "2027-08-06" };
  await trust("POST", "/api/campaigns", mine);
  const { id } = (await network("POST", "/api/campaigns", theirs)).json;
  alertsFor(store, "Child Health Trust");
  await notifier.run();
  inbox.length = 0;
  await network("PUT", `/api/campaigns/${id}`, { ...theirs, start: "2027-08-05", end: "2027-08-08" });
  await notifier.run();
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].text, /Theirs \(Malaria Relief Network\) moved\. New dates: 5 Aug[^]*It still meets your Ours/);
  assert.doesNotMatch(inbox[0].text, /OVERLAPS WITH YOUR CAMPAIGNS/); // said once
  await network("PUT", `/api/campaigns/${id}`, { ...theirs, start: "2027-10-05", end: "2027-10-08" });
  await notifier.run();
  assert.match(inbox[1].text, /The dates of your Ours are now clear/);
  assert.equal(await notifier.run(), 0);
  await network("PUT", `/api/campaigns/${id}`, theirs); // meets it again
  await notifier.run();
  await network("PUT", `/api/campaigns/${id}`, { ...theirs, status: "cancelled" });
  await notifier.run();
  assert.match(inbox.at(-1).subject, /Theirs .* is cancelled/);
  // Our own move is not news about them
  const n = inbox.length;
  const own = store.campaigns().find((x) => x.name === "Ours");
  await trust("PUT", `/api/campaigns/${own.id}`, { ...mine, start: "2027-12-01", end: "2027-12-03" });
  await notifier.run();
  assert.equal(inbox.length, n);
});

test("an organisation's feed holds its campaigns and those that meet them", async (t) => {
  const { client, signedIn } = await start(t), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  await trust("POST", "/api/campaigns", { ...CAMPAIGN, name: "Ours", start: "2027-08-01", end: "2027-08-04" });
  await network("POST", "/api/campaigns", { ...CAMPAIGN, name: "Neighbour", start: "2027-08-03", end: "2027-08-06" });
  await network("POST", "/api/campaigns", { ...CAMPAIGN, name: "Far away", start: "2027-11-03", end: "2027-11-06" });
  const { text } = await client()("GET", `/calendar.ics?org=${encodeURIComponent("Child Health Trust")}`);
  assert.match(text, /Ours/); assert.match(text, /Neighbour/); assert.doesNotMatch(text, /Far away/);
  assert.equal((await client()("GET", "/calendar.ics?org=Nobody")).status, 404);
});

test("a linked sheet can lead only to a public address", async () => {
  const id = "a".repeat(44);
  assert.equal(sheetUrl(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing#gid=42`), `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=42`);
  assert.equal(sheetUrl(`https://docs.google.com/spreadsheets/d/e/${id}/pub?output=csv`), `https://docs.google.com/spreadsheets/d/e/${id}/pub?output=csv`);
  ["http://example.org/a.csv", "file:///etc/passwd", "https://127.0.0.1/a", "https://2130706433/a", "https://[::1]/a", "https://[::ffff:10.0.0.1]/a", "https://169.254.169.254/latest", "https://user:pw@example.org/a", "https://example.org:8443/a", "nonsense"].forEach((x) => assert.equal(sheetUrl(x), null, x));
  ["10.1.2.3", "172.20.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::1", "2001:0:1::1", "2001::1"].forEach((x) => assert.equal(isPublic(x), false, x));
  ["8.8.8.8", "2001:4860:4860::8888", "2606:4700::1111"].forEach((x) => assert.equal(isPublic(x), true, x));
  await assert.rejects(fetchSheet("https://localhost/a.csv"), SheetProblem); // a name that leads back to this computer
});

test("a linked sheet is read every day, and many changes at once wait for the owner", async (t) => {
  const head = "name,category,districts,start_date,end_date,status\n", row = (n, start = "2027-08-01", end = "2027-08-03") => `Round ${n},Polio,DEMO_SAGARA,${start},${end},planned\n`;
  let sheet = head + row(1) + row(2);
  const { client, signedIn, store, server } = await start(t, { fetchSheet: async () => { if (sheet === null) throw new SheetProblem("The sheet could not be opened."); return Buffer.from(sheet); } });
  const trust = await signedIn("Child Health Trust"), url = "https://example.org/plan.csv", org = idOf(store, "Child Health Trust");
  const mine = () => store.campaigns().filter((x) => x.orgId === org && x.name.startsWith("Round")), at = (n) => mine().find((x) => x.name === `Round ${n}`);
  const linked = async (call = trust) => (await call("GET", "/api/bootstrap")).json.org.sheet;
  const nextDay = async () => { store.run("UPDATE sheets SET checked = 0"); await server.readSheets(); };
  assert.equal((await client()("POST", "/api/sheet", { url })).status, 401);
  assert.equal((await trust("POST", "/api/sheet", { url: "https://10.0.0.1/x" })).status, 400);
  assert.equal((await trust("POST", "/api/sheet", { url })).json.rows.length, 2);
  assert.equal(mine().length, 0); // looking saves nothing
  assert.equal((await trust("POST", "/api/sheet", { action: "link", url })).status, 200);
  assert.equal(mine().length, 2);
  assert.equal((await linked()).url, url);
  assert.equal(await linked(await signedIn("Malaria Relief Network")), null); // the link opens the sheet, so it is private

  sheet = head + row(1, "2027-08-10", "2027-08-12") + row(2) + "Bad,Polio,Nowhere,2027-08-01,2027-08-02,planned\n";
  await server.readSheets();
  assert.equal(at(1).start, "2027-08-01"); // read already today
  await nextDay();
  assert.equal(at(1).start, "2027-08-10");
  assert.match((await linked()).note, /1 changed\. Published\. 1 row could not be read: row 4, Unknown district/);

  sheet = head + row(1, "2027-08-10", "2027-08-12"); // a row went missing: its campaign stays
  await nextDay();
  assert.equal(at(2).status, "planned");
  assert.match((await linked()).note, /No longer in the sheet: Round 2/);

  sheet = head + [3, 4, 5, 6, 7, 8].map((n) => row(n)).join("");
  await nextDay();
  assert.equal(mine().length, 2);
  assert.equal((await linked()).state, "held");
  assert.equal((await trust("POST", "/api/sheet", { action: "publish" })).status, 200);
  assert.equal(mine().length, 8);

  sheet = null;
  await nextDay();
  assert.deepEqual([(await linked()).state, mine().length], ["problem", 8]);
  sheet = "<html>nothing</html>";
  await nextDay();
  assert.match((await linked()).note, /needs these columns/);
  await trust("POST", "/api/sheet", { action: "remove" });
  assert.equal(await linked(), null);
  assert.equal(mine().length, 8); // the campaigns stay
});

test("with a confirmed email, one click follows a district", async (t) => {
  const { client, signedIn, store, inbox } = await start(t), trust = await signedIn("Child Health Trust"), district = "DEMO_SAGARA";
  const me = async () => (await trust("GET", "/api/bootstrap")).json.org;
  assert.equal((await trust("POST", "/api/subscriptions", { district })).status, 409); // no confirmed address yet
  alertsFor(store, "Child Health Trust");
  assert.deepEqual([(await me()).alertEmail, (await me()).follows], ["org@example.org", []]);
  inbox.length = 0;
  assert.equal((await trust("POST", "/api/subscriptions", { district })).json.email, "org@example.org");
  assert.ok(!inbox.some((m) => /confirm/i.test(m.subject)));
  assert.equal((await trust("POST", "/api/subscriptions", { district })).status, 200); // twice is the same as once
  assert.deepEqual((await me()).follows, [district]);
  assert.equal((await client()("POST", "/api/subscriptions", { district })).status, 400); // a visitor still gives an address
  assert.equal((await client()("POST", "/api/subscriptions/stop", { district })).status, 401);
  await trust("POST", "/api/subscriptions/stop", { district });
  assert.deepEqual((await me()).follows, []);
});

/* ---------- an organisation's own online calendar ---------- */
const ics = (...events) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...Object.entries(e).map(([k, v]) => `${k}:${v}`.replace(/^(\S+?;\S+?):/, "$1:")), "BEGIN:VALARM", "DESCRIPTION:Reminder", "END:VALARM", "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const allDay = (UID, SUMMARY, from, until, more = {}) => ({ UID, SUMMARY, "DTSTART;VALUE=DATE": from, "DTEND;VALUE=DATE": until, ...more });

test("an event in Bellary North is not also in Bellary", () => {
  const districts = [{ code: "A", name: "Bellary" }, { code: "B", name: "Bellary North" }], placesOf = (LOCATION) => readEvents(ics(allDay("1", "Polio", "20270112", "20270114", { LOCATION })), { timeZone: "Asia/Kolkata", districts, findDistrict: (n) => districts.find((d) => d.name === n)?.code ?? null })[0].districts;
  assert.deepEqual(placesOf("Bellary North"), ["B"]);
  assert.deepEqual(placesOf("Bellary"), ["A"]);
  assert.deepEqual(placesOf("Bellary North and Bellary").sort(), ["A", "B"]);
});
test("events are read with the right days, and only real days count", () => {
  const districts = [{ code: "A", name: "Bellary" }, { code: "B", name: "Bengaluru" }], read = (...events) => readEvents(ics(...events), { timeZone: "Asia/Kolkata", districts, findDistrict: (n) => districts.find((d) => d.name === n)?.code ?? null });
  const days = (e) => { const [x] = read({ UID: "1", SUMMARY: "Polio", ...e }); return [x.start, x.end]; };
  assert.deepEqual(days({ "DTSTART;VALUE=DATE": "20270112", "DTEND;VALUE=DATE": "20270117" }), ["2027-01-12", "2027-01-16"]); // the end is not included
  assert.deepEqual(days({ "DTSTART;VALUE=DATE": "20270112" }), ["2027-01-12", "2027-01-12"]);
  assert.deepEqual(days({ DTSTART: "20270112T200000Z", DTEND: "20270112T210000Z" }), ["2027-01-13", "2027-01-13"]); // already the 13th in India
  assert.deepEqual(days({ 'DTSTART;TZID="Asia/Kolkata"': "20270112T080000", 'DTEND;TZID="Asia/Kolkata"': "20270114T000000" }), ["2027-01-12", "2027-01-13"]);
  assert.deepEqual(days({ "DTSTART;VALUE=DATE": "20270112", DURATION: "P5D" }), ["2027-01-12", "2027-01-16"]);
  const [x] = read(allDay("2", "Vit A round\\, north", "20270112", "20270114", { LOCATION: "Bellary\\; town hall", DESCRIPTION: "A long line that is\r\n  folded" }));
  assert.deepEqual([x.name, x.category, x.districts, x.note, x.likely], ["Vit A round, north", "Vitamin A", ["A"], "Bellary; town hall. A long line that is folded", true]);
  const left = read(allDay("3", "Weekly", "20270112", "20270113", { RRULE: "FREQ=WEEKLY" }), allDay("x@campaign-calendar", "Ours", "20270112", "20270114"), allDay("4", "Bad", "20271345", "20271346"), { UID: "5", SUMMARY: "Polio meeting in Bellary", DTSTART: "20270112T100000", DTEND: "20270112T110000" });
  assert.deepEqual(left.map((e) => [e.name, e.likely]), [["Polio meeting in Bellary", false]]);
  assert.equal(isCalendar(Buffer.from("\uFEFFBEGIN:VCALENDAR\r\n")), true);
  assert.equal(isCalendar(Buffer.from("name,category\n")), false);
});

test("a link to a calendar page leads to the calendar itself", () => {
  const file = "https://calendar.google.com/calendar/ical/example-team%40group.calendar.google.com/public/basic.ics";
  assert.equal(sheetUrl("https://calendar.google.com/calendar/embed?src=example-team%40group.calendar.google.com&ctz=Asia%2FKolkata"), file);
  assert.equal(sheetUrl(`https://calendar.google.com/calendar/u/0?cid=${Buffer.from("example-team@group.calendar.google.com").toString("base64url")}`), file);
  assert.equal(sheetUrl("webcal://example.org/plan.ics"), "https://example.org/plan.ics");
  assert.equal(sheetUrl("webcal://127.0.0.1/plan.ics"), null);
});

test("a linked calendar publishes only what its owner chose, and follows its dates", async (t) => {
  const polio = (from = "20270801", until = "20270804", more) => allDay("p", "Polio round", from, until, more), dentist = allDay("d", "Family holiday", "20270810", "20270815");
  let file = ics(polio(), dentist, { UID: "m", SUMMARY: "Budget meeting", DTSTART: "20270801T100000", DTEND: "20270801T110000" });
  const { signedIn, client, store, server, notifier, inbox } = await start(t, { fetchSheet: async () => Buffer.from(file) }), trust = await signedIn("Child Health Trust"), url = "https://example.org/plan.ics";
  const org = idOf(store, "Child Health Trust"), before = store.campaigns().filter((c) => c.orgId === org).length, mine = () => store.campaigns().filter((c) => c.orgId === org).slice(0), named = (n) => mine().find((c) => c.name === n);
  const linked = async () => (await trust("GET", "/api/bootstrap")).json.org.sheet, nextDay = async () => { store.run("UPDATE sheets SET checked = 0"); await server.readSheets(); };
  const look = async () => (await trust("POST", "/api/sheet", { url })).json, answer = (r, x = {}) => ({ reference: r.entry.reference, category: "Polio", districts: ["DEMO_SAGARA"], status: "planned", skip: false, ...x });
  const seen = await look();
  assert.equal(seen.kind, "calendar");
  assert.deepEqual(seen.rows.map((r) => [r.entry.name, r.on]), [["Polio round", true], ["Family holiday", true], ["Budget meeting", false]]);
  assert.equal(seen.rows[0].entry.category, "Polio");
  assert.match(seen.rows[0].errors.join(), /district is needed/);
  assert.equal(mine().length, before); // looking saves nothing

  const [p, holiday, meeting] = seen.rows;
  assert.equal((await trust("POST", "/api/sheet", { action: "link", url, rows: [answer(p), answer(holiday, { skip: true }), answer(meeting, { skip: true })] })).status, 200);
  assert.equal(mine().length, before + 1);
  assert.deepEqual([(await linked()).kind, (await linked()).state, (await linked()).waiting], ["calendar", "ok", 0]);
  assert.doesNotMatch(JSON.stringify((await client()("GET", "/api/campaigns")).json), /holiday|Budget/i); // private events stay private

  // The owner changes the type here and the dates there. Both hold. A new event waits
  const c = named("Polio round");
  await trust("PUT", `/api/campaigns/${c.id}`, { ...c, category: "Vitamin A", status: "confirmed" });
  file = ics(polio("20270805", "20270808"), dentist, allDay("n", "Cholera round", "20270901", "20270904", { LOCATION: "Sagara" }));
  alertsFor(store, "Child Health Trust"); await notifier.run(); inbox.length = 0;
  await nextDay();
  assert.deepEqual([named("Polio round").start, named("Polio round").end, named("Polio round").category, named("Polio round").status], ["2027-08-05", "2027-08-07", "Vitamin A", "confirmed"]);
  assert.equal(named("Cholera round"), undefined);
  assert.match((await linked()).note, /1 changed\. Published\. 1 event waits for your answer: Cholera round\./);
  await notifier.run();
  assert.ok(inbox.some((m) => /Your calendar needs a look/.test(m.subject) || /YOUR CALENDAR/.test(m.text)));

  // Answering it keeps the earlier answers
  const again = await look(), fresh = again.rows.find((r) => r.entry.name === "Cholera round");
  assert.deepEqual(again.rows.map((r) => [r.entry.name, r.on]).sort(), [["Cholera round", true], ["Family holiday", false], ["Polio round", true]]);
  await trust("POST", "/api/sheet", { action: "link", url, rows: [answer(fresh, { category: "Cholera vaccination" })] });
  assert.equal(named("Cholera round").category, "Cholera vaccination");
  assert.equal(named("Polio round").category, "Vitamin A");
  assert.equal((await linked()).waiting, 0);

  // Cancelled there is cancelled here. A deleted event is only reported
  file = ics(polio("20270805", "20270808", { STATUS: "CANCELLED" }), dentist);
  await nextDay();
  assert.equal(named("Polio round").status, "cancelled");
  assert.equal(named("Cholera round").status, "planned");
  assert.match((await linked()).note, /No longer in the calendar: Cholera round/);
  file = ics();
  assert.equal((await trust("POST", "/api/sheet", { url })).status, 400);
});

test("the guide for developers is a page, with this calendar's address", async (t) => {
  const { client } = await start(t), { text } = await client()("GET", "/connect");
  assert.match(text, /<a href="\/#tab=import">← Back to Import<\/a>[\s\S]*<h1>/);
  assert.match(text, /<strong><a href="\/">Shared campaign calendar<\/a><\/strong>/);
  assert.match(text, /<h2 id="send-your-campaigns">/);
  assert.doesNotMatch(text, /localhost:8080|mcp\.js|README/);
  assert.equal(toHtml("a **`b` b** `<c>` [d](#e) [f](g.md)"), '<p>a <strong><code>b</code> b</strong> <code>&lt;c&gt;</code> <a href="#e">d</a> f</p>');
});

/* ---------- merging two campaigns into one bar ---------- */
const mergeSetup = async (t) => {
  const s = await jointSetup(t), add = async (call, changes) => (await call("POST", "/api/campaigns", { ...CAMPAIGN, name: "Extra", category: "Deworming", districts: ["DEMO_SAGARA"], start: "2027-05-24", end: "2027-05-28", ...changes })).json.id;
  const merge = (call, ...campaigns) => call("POST", "/api/merge", { campaigns }), answer = (call, id, body) => call("POST", `/api/rounds/${id}/answer`, body);
  return { ...s, add, merge, answer };
};

test("campaigns of one organisation merge at once, and separate again without a reason", async (t) => {
  const { trust, network, client, id, add, merge, answer, round, store, overlap } = await mergeSetup(t);
  const second = await add(trust, {}), before = JSON.stringify(store.campaigns());
  assert.equal((await merge(client(), id, second)).status, 401);
  assert.equal((await merge(network, id, second)).status, 403);
  const made = await merge(trust, id, second);
  assert.equal(made.json.status, "agreed");
  let r = await round();
  assert.deepEqual([r.merge, r.status, r.districts, r.start, r.end], [true, "agreed", ["DEMO_SAGARA"], "2027-05-23", "2027-05-28"]);
  assert.equal((await merge(trust, second, id)).status, 409);
  assert.equal((await answer(network, made.json.id, { answer: "no" })).status, 403);
  assert.equal((await answer(trust, made.json.id, { answer: "no" })).status, 200);
  r = await round();
  assert.equal(r.status, "ended");
  assert.equal(JSON.stringify(store.campaigns()), before); // merging never changes a campaign
  assert.equal((await merge(trust, id, second)).json.status, "agreed"); // and can be done again
  assert.deepEqual((await overlap()).joint, []);
});

test("campaigns of two organisations merge only after the other side agrees, whoever starts", async (t) => {
  const { trust, cell, network, id, hcmId, add, merge, answer, round, overlap, follow, notifier, mail } = await mergeSetup(t);
  await follow(trust, "/api/contact", { email: "trust@example.org" });
  // The coordinator starts: it answers for HCM, not for the partner
  const asked = await merge(cell, id, hcmId);
  assert.equal(asked.json.status, "proposed");
  assert.deepEqual((await round()).members.map((m) => [m.campaign === id, m.answer]).sort(), [[false, "yes"], [true, "waiting"]]);
  await notifier.run();
  assert.match(mail("trust@example.org").subject, /merge/i);
  assert.equal((await answer(cell, asked.json.id, { answer: "yes" })).json.status, "proposed"); // no answering for the partner
  assert.equal((await answer(trust, asked.json.id, { answer: "no" })).status, 400); // declining needs a reason
  await answer(trust, asked.json.id, { answer: "no", reason: "Too heavy for our teams" });
  assert.equal((await round()).status, "ended");
  assert.deepEqual((await round()).members.filter((m) => m.answer === "no").map((m) => [m.how, m.reason]), [["declined", "Too heavy for our teams"]]);
  assert.equal((await overlap()).open, true); // it needs an answer again
  // The partner starts
  const again = await merge(trust, id, hcmId);
  assert.equal(again.json.status, "proposed");
  assert.equal((await answer(cell, again.json.id, { answer: "yes" })).json.status, "agreed");
  assert.deepEqual((await overlap()).joint, ["DEMO_ASHWATI", "DEMO_SAGARA"]);
  // A coordinator for two partners: both have to agree. And no third campaign over the head of another organisation
  const theirs = await add(network, {}), mine = await add(trust, { name: "Mine", category: "Nutrition screening" });
  assert.equal((await merge(trust, mine, id)).status, 409);
  const both = await merge(cell, theirs, mine);
  assert.equal(both.json.status, "proposed");
  assert.equal((await answer(trust, both.json.id, { answer: "yes" })).json.status, "proposed");
  assert.equal((await answer(network, both.json.id, { answer: "yes" })).json.status, "agreed");
});

test("only campaigns that share a district and are close in time can merge", async (t) => {
  const { trust, id, add, merge } = await mergeSetup(t);
  const elsewhere = await add(trust, { districts: ["DEMO_MALNAD"] }), late = await add(trust, { name: "Late", start: "2027-08-01", end: "2027-08-03" });
  assert.match((await merge(trust, id, elsewhere)).json.message, /do not share a district/);
  assert.match((await merge(trust, id, late)).json.message, /days apart/);
  assert.equal((await merge(trust, id, id)).status, 400);
  assert.equal((await merge(trust, id, "nothing")).status, 400);
  const second = await add(trust, { name: "Second" }), third = await add(trust, { name: "Third", category: "Nutrition screening" });
  const { id: made } = (await merge(trust, id, second)).json;
  assert.equal((await merge(trust, third, id)).json.id, made); // one organisation can put a third campaign in
});

test("a merged bar follows small moves, separates by itself on a big one, and stays separate", async (t) => {
  const { trust, cell, id, hcmId, merge, answer, round, fromHcmRead, notifier, follow, mail } = await mergeSetup(t);
  await follow(trust, "/api/contact", { email: "trust@example.org" });
  const { id: made } = (await merge(trust, id, hcmId)).json;
  await answer(cell, made, { answer: "yes" });
  await notifier.run();
  fromHcmRead({ start: "2027-05-20", end: "2027-05-30" });
  assert.deepEqual((({ status, start, end }) => [status, start, end])(await round()), ["agreed", "2027-05-20", "2027-05-30"]);
  fromHcmRead({ start: "2027-07-20", end: "2027-07-25" });
  let r = await round();
  assert.deepEqual([r.status, /Bednet moved to 20 Jul 2027 to 25 Jul 2027/.test(r.split)], ["ended", true], r.split);
  await notifier.run();
  assert.match(mail("trust@example.org").text, /Bednet moved/);
  fromHcmRead();
  assert.equal((await round()).status, "ended");
  assert.equal((await merge(trust, id, hcmId)).json.status, "proposed"); // merging again asks again
});

test("a new organisation is not verified until a coordinator says so, and everyone sees it", async (t) => {
  const { client, signedIn } = await start(t), guest = client(), joined = client(), coordinator = await signedIn("State Coordination Cell");
  await joined("POST", "/api/join", { name: "Ministry of Health", email: "someone@example.org", password: "river stones 9" });
  const { id } = (await joined("POST", "/api/campaigns", CAMPAIGN)).json, seen = async () => (await guest("GET", "/api/campaigns")).json.campaigns.find((c) => c.id === id).unverified;
  assert.equal(await seen(), true);
  assert.equal((await guest("GET", "/api/campaigns")).json.campaigns.filter((c) => c.unverified).length, 1); // HCM and checked partners carry no mark
  assert.equal((await joined("GET", "/api/bootstrap")).json.org.verified, false);
  const org = (await coordinator("GET", "/api/partners")).json.partners.find((p) => p.name === "Ministry of Health");
  assert.equal((await joined("POST", "/api/partners", { id: org.id, action: "verify" })).status, 403);
  assert.equal((await coordinator("POST", "/api/partners", { id: org.id, action: "verify" })).status, 200);
  assert.equal(await seen(), undefined);
  await coordinator("POST", "/api/partners", { id: org.id, action: "unverify" });
  assert.equal(await seen(), true);
});

test("the owner says that a campaign started or finished, once its dates allow it", async (t) => {
  const { signedIn, store } = await start(t), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  const { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json, say = async (who, status) => (await who("POST", `/api/campaigns/${id}/confirm`, { status })).status, status = () => store.campaigns().find((c) => c.id === id).status;
  assert.equal(await say(trust, "confirmed"), 409); // it has not started
  store.run("UPDATE campaigns SET start = ?, end = ? WHERE id = ?", TODAY, TODAY, id);
  assert.equal(await say(network, "confirmed"), 403);
  assert.equal(await say(trust, "completed"), 409); // it is still running
  assert.equal(await say(trust, "cancelled"), 409);
  assert.equal(await say(trust, "confirmed"), 200);
  assert.equal(status(), "confirmed");
  store.run("UPDATE campaigns SET start = '2020-01-01', end = '2020-01-02' WHERE id = ?", id);
  assert.equal(await say(trust, "completed"), 200);
  assert.equal(status(), "completed");
});

test("the page about this calendar says who looks after it, and names the AI only where there is one", async (t) => {
  const off = (await (await start(t)).client()("GET", "/about")).text, on = (await (await start(t, { readQuestion: async () => ({}) })).client()("GET", "/about")).text;
  assert.match(off, /State Coordination Cell coordinates this calendar/);
  assert.match(off, /Everyone, also without an account/);
  assert.doesNotMatch(off, /What the AI reads/);
  assert.match(on, /What the AI reads/);
});

test("results are private: others see only sums with enough organisations in them, and never a name or a note", async (t) => {
  const { client, signedIn, store } = await start(t), see = async (call) => (await call("GET", "/api/insights")).json;
  const guest = await see(client()), trust = await see(await signedIn("Child Health Trust")), cell = await see(await signedIn("State Coordination Cell"));
  assert.deepEqual(guest.results, []);
  assert.doesNotMatch(JSON.stringify([guest, trust.totals]), /Child Health|Immunisation Alliance|Malaria Relief|note|vehicle/);
  assert.ok(guest.totals.types.length && guest.totals.districts.length && guest.totals.causes.length);
  assert.ok(!guest.totals.types.some((x) => x.key === "Bednet distribution")); // one organisation only: the sum would be its own result
  assert.ok(cell.totals.types.some((x) => x.key === "Bednet distribution"));
  assert.equal(trust.results.length, store.pastResults(store.one("SELECT id FROM orgs WHERE name = 'Child Health Trust'").id).length);
  assert.ok(trust.results.every((r) => !r.org) && cell.results.some((r) => r.org === "Immunisation Alliance"));
  assert.deepEqual(trust.results.map((r) => r.percent), trust.results.map((r) => r.percent).sort((a, b) => a - b));
  const seen = async (call) => (await call("GET", "/api/campaigns")).json.campaigns.filter((c) => c.lessons || c.results);
  assert.equal((await seen(client())).length, 0);
  const mine = await seen(await signedIn("Child Health Trust"));
  assert.ok(mine.length && mine.every((c) => c.org === "Child Health Trust"));
});

test("the owner says how a finished campaign went, and the next one there gets a reminder", async (t) => {
  const { signedIn, store } = await start(t), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  const { id } = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, category: "Cholera vaccination" })).json, next = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, name: "Next", category: "Cholera vaccination", start: "2027-06-01", end: "2027-06-03" })).json.id;
  const save = (who, body) => who("POST", `/api/campaigns/${id}/results`, { rows: [{ district: "DEMO_SAGARA", target: 1000, reached: 610 }], cause: "transport", note: " no  truck ", ...body });
  assert.equal((await save(trust)).status, 409); // not finished yet
  store.run("UPDATE campaigns SET start = '2026-01-01', end = '2026-01-04' WHERE id = ?", id);
  assert.equal((await save(network)).status, 403);
  for (const bad of [{ rows: [] }, { rows: [{ district: "ELSEWHERE", target: 1, reached: 1 }] }, { rows: [{ district: "DEMO_SAGARA", target: 0, reached: 1 }] }, { rows: [{ district: "DEMO_SAGARA", target: 10, reached: 101 }] }, { cause: "nonsense" }]) assert.equal((await save(trust, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await save(trust)).status, 200);
  const find = async (who, x) => (await who("GET", "/api/campaigns")).json.campaigns.find((c) => c.id === x);
  const done = await find(trust, id), planned = await find(trust, next);
  assert.deepEqual([done.status, done.results.rows[0].percent, done.results.note], ["completed", 61, "no truck"]);
  assert.deepEqual([planned.lessons[0].percent, planned.lessons[0].tip], [61, "Arrange transport before the campaign starts."]);
  assert.equal((await find(network, next)).lessons, undefined);
  await save(trust, { rows: [{ district: "DEMO_SAGARA", target: 1000, reached: 900 }], cause: "none" }); // corrected: replaced, not added
  assert.equal((await find(trust, id)).results.rows.length, 1);
  assert.equal((await find(trust, next)).lessons, undefined);
});

test("a missed place is shared by choice, taken up by another organisation, and closed or opened again", async (t) => {
  const { client, signedIn, store } = await start(t), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network"), cell = await signedIn("State Coordination Cell");
  const add = async (who, name, from, to, more = {}) => (await who("POST", "/api/campaigns", { ...CAMPAIGN, category: "Cholera vaccination", name, start: from, end: to, ...more })).json.id;
  const first = await add(trust, "First", "2027-03-01", "2027-03-04"), over = (id) => store.run("UPDATE campaigns SET start = '2026-01-01', end = '2026-01-04' WHERE id = ?", id);
  over(first);
  const save = (who, id, body) => who("POST", `/api/campaigns/${id}/results`, { rows: [{ district: "DEMO_SAGARA", target: 1000, reached: 610, missed: "River villages" }], cause: "transport", note: "No truck", worked: "Market post", ...body });
  const look = async (who) => { const i = (await who("GET", "/api/insights")).json; return { shared: i.shared.filter((x) => x.category === "Cholera vaccination"), gaps: i.gaps.filter((x) => x.category === "Cholera vaccination") }; };
  assert.equal((await save(trust, first)).status, 200);
  assert.deepEqual(await look(network), { shared: [], gaps: [] }); // nothing is shared without a yes
  assert.equal((await look(trust)).gaps[0].private, true);
  await save(trust, first, { shared: 1 });
  const seen = await look(network), text = JSON.stringify(seen);
  assert.deepEqual([seen.shared[0].level, seen.shared[0].worked, seen.shared[0].month, seen.shared[0].org, seen.gaps[0].missed], ["some", "Market post", "2026-01", null, "River villages"]);
  assert.ok(!/610|1000|"percent"|Child Health/.test(text) && !text.includes(first)); // no numbers, no name, nothing that leads to the campaign
  assert.deepEqual(await look(client()), { shared: [], gaps: [] });
  const stranger = client(); await stranger("POST", "/api/join", { name: "New Partner", email: "new@example.org", password: "river stones 9" });
  assert.deepEqual(await look(stranger), { shared: [], gaps: [] }); // not verified yet
  await save(trust, first, { shared: 2 });
  assert.equal((await look(network)).shared[0].org, "Child Health Trust");

  const { key } = seen.gaps[0], next = await add(network, "Next", "2027-06-01", "2027-06-04"), cover = async (who, campaign, k = key) => (await who("POST", `/api/gaps/${k}/cover`, { campaign })).status;
  assert.equal(await cover(client(), next), 401);
  assert.equal(await cover(stranger, next), 404);
  assert.equal(await cover(trust, next), 403);
  assert.equal(await cover(network, await add(network, "Other type", "2027-06-01", "2027-06-04", { category: "Polio" })), 409);
  assert.equal(await cover(network, next), 200);
  assert.equal((await look(trust)).gaps[0].cover.org, "Malaria Relief Network");
  assert.equal(await cover(trust, await add(trust, "Late", "2027-07-01", "2027-07-02")), 409); // someone already does
  await save(trust, first, { shared: 1, note: "Corrected" });
  assert.equal((await look(network)).gaps[0].cover.name, "Next"); // a correction keeps the promise
  await network("PUT", `/api/campaigns/${next}`, { ...CAMPAIGN, category: "Cholera vaccination", name: "Next", start: "2027-06-01", end: "2027-06-04", status: "cancelled" });
  assert.equal((await look(trust)).gaps[0].cover, null); // the promise ends with the campaign
  store.run("UPDATE campaigns SET status = 'planned' WHERE id = ?", next);

  store.run("UPDATE campaigns SET start = '2026-02-01', end = '2026-02-04' WHERE id = ?", next);
  await save(network, next, { rows: [{ district: "DEMO_SAGARA", target: 10, reached: 9 }], cause: "none", covered: [] });
  assert.equal((await look(trust)).gaps[0].cover, null); // not reached: open for the next one
  await cover(network, null);
  store.run("UPDATE past_results SET covered_by = ? WHERE key = ?", next, key);
  await save(network, next, { rows: [{ district: "DEMO_SAGARA", target: 10, reached: 9 }], cause: "none", covered: [key] });
  assert.equal((await look(trust)).gaps.length, 0);
  assert.equal((await look(cell)).gaps.length, 0);
});

test("overlaps never offer to combine what the merge advice keeps apart", async () => {
  const { fitOf } = await import("../public/fit.js"), { CATEGORIES } = await import("../lib/categories.js"), { explain } = await import("../lib/overlaps.js");
  const c = (category) => ({ category, start: "2027-03-01", end: "2027-03-05" });
  for (const a of CATEGORIES) for (const b of CATEGORIES) {
    if (a === b || fitOf(c(a), c(b)).level !== "apart") continue;
    const { type, reason } = explain(c(a), c(b), 0);
    assert.equal(type, "clash", `${a} ${b}`);
    assert.match(reason, /Ask a health expert first/, `${a} ${b}`);
  }
});

test("a planned campaign does not run just because its day has come", async () => {
  globalThis.document ??= {};
  const { phaseOf } = await import("../public/parts.js"), at = (status, start, end) => phaseOf({ status, start, end }, "2027-03-10");
  assert.equal(at("planned", "2027-03-11", "2027-03-12"), "planned");
  assert.equal(at("planned", "2027-03-10", "2027-03-12"), "unconfirmed");
  assert.equal(at("confirmed", "2027-03-10", "2027-03-10"), "running");
  assert.equal(at("confirmed", "2027-03-01", "2027-03-09"), "ended");
  assert.equal(at("planned", "2027-03-01", "2027-03-09"), "unclosed");
  assert.equal(at("completed", "2027-03-01", "2027-03-09"), "completed");
  assert.equal(at("cancelled", "2027-03-01", "2027-03-12"), "cancelled");
});

test("advice on merging covers every pair of types, only advises, and names its sources", async () => {
  const { fitOf, LEVELS } = await import("../public/fit.js"), { CATEGORIES } = await import("../lib/categories.js");
  const c = (category) => ({ category });
  for (const a of CATEGORIES) for (const b of CATEGORIES) {
    const [x, y] = [fitOf(c(a), c(b)), fitOf(c(b), c(a))];
    assert.ok(LEVELS[x.level] && x.points.length, `${a} ${b}`);
    assert.equal(x.level, y.level, `${a} ${b}`);
    x.from.forEach(([name, link]) => assert.ok(name && link.startsWith("https://")));
  }
  assert.equal(fitOf(c("Bednet distribution"), c("Polio (OPV)")).level, "parts");
  assert.equal(fitOf(c("Vitamin A"), c("Vitamin A")).level, "check");
  assert.equal(fitOf(c("Eye camps"), c("Vitamin A")).level, "none");
});

test("an AI suggestion keeps only what the facts support, and never looks safer than the rules", () => {
  const base = { today: TODAY, campaigns: [], districtName: (d) => d }, a = c("a", "2027-01-10", "2027-01-14", "Deworming"), b = c("b", "2027-01-12", "2027-01-16", "Mass drug administration");
  const about = factsAbout(a, b, base), point = (text, extra = {}) => ({ topic: "Timing", tone: "info", text, facts: [3], ...extra });
  assert.match(about.facts[2].text, /Both run on 3 days: 12 Jan 2027 to 14 Jan 2027/);
  const read = readAdvice({ level: "good", tip: "Save 40% now", points: [point("They share 3 days."), point("It saves 25% of the cost."), point("No fact behind this.", { facts: [] }), point("Unknown fact.", { facts: [99] }), point("It is safe.", { topic: "Safety" }), point("Odd.", { tone: "shout" })] }, about);
  assert.equal(read.level, "apart"); // the rules say apart, so the AI cannot say good
  assert.deepEqual(read.points.map((p) => p.text), ["Both may contain the same medicine, so people could get it twice.", "They share 3 days."]);
  assert.equal(read.tip, null); // 40 is in no fact
  assert.deepEqual(read.basis.map((f) => f.text), [about.facts[2].text]);
  for (const bad of [null, {}, { points: "x" }, { level: "good", points: [point("Reaches 99% of people.")] }]) assert.equal(readAdvice(bad, about), null);
  const known = factsAbout(c("a", "2027-01-10", "2027-01-14", "Polio"), c("b", "2027-01-12", "2027-01-16", "Vitamin A"), base), unknown = factsAbout(c("a", "2027-01-10", "2027-01-14", "Eye camp"), b, base);
  assert.equal(readAdvice({ level: "apart", points: [point("They share 3 days.")] }, known).level, "apart"); // more careful is fine
  assert.equal(readAdvice({ level: "good", points: [point("They share 3 days.")] }, unknown).level, "parts");
  const apart = factsAbout(c("a", "2027-01-10", "2027-01-11"), c("b", "2027-01-14", "2027-01-16", "Vitamin A"), base);
  assert.match(apart.facts[2].text, /never run on the same day.* starts 3 days after/);
});

test("the AI gets facts without names, past results only for those who may see them, and a failure changes nothing", async (t) => {
  let sent = [], fail = false;
  const advise = async (facts) => { sent.push(facts); if (fail) throw new Error("down"); return { level: "good", tip: null, points: [{ topic: "Timing", tone: "good", text: "They share days.", facts: [3] }] }; };
  const app = await start(t, { advise }), { store } = app;
  const trust = await app.signedIn("Child Health Trust"), cell = await app.signedIn("State Coordination Cell"), alliance = await app.signedIn("Immunisation Alliance"), network = await app.signedIn("Malaria Relief Network");
  const add = async (call, name, category) => (await call("POST", "/api/campaigns", { ...CAMPAIGN, name, category, districts: ["DEMO_SAGARA"], start: "2027-05-10", end: "2027-05-14" })).json.id;
  const a = await add(trust, "Secret trust name", "Vitamin A"), b = await add(alliance, "Secret alliance name", "Measles-rubella");
  const past = (org, id, category, note) => store.addPastResult(store.one("SELECT id FROM orgs WHERE name = ?", org).id, id, { category, district: "DEMO_SAGARA", start: "2026-02-01", end: "2026-02-05", target: 1000, reached: 610, note, sample: true });
  past("Child Health Trust", "p1", "Vitamin A", "Trust note"); past("Immunisation Alliance", "p2", "Measles-rubella", "Alliance note");
  const ask = (call, ...campaigns) => call("POST", "/api/merge/advice", { campaigns }), words = () => JSON.stringify(sent.at(-1));
  assert.equal((await ask(app.client(), a, b)).status, 401);
  assert.equal((await ask(network, a, b)).status, 403);
  assert.equal((await ask(trust, a)).status, 400);
  const mine = await ask(trust, a, b);
  assert.deepEqual([mine.status, mine.json.sample, mine.json.points[0].text], [200, true, "They share days."]);
  assert.match(words(), /reached 61%.*Trust note/);
  assert.doesNotMatch(words(), /Alliance note|Secret|Child Health|Immunisation Alliance/);
  await ask(trust, b, a);
  assert.equal(sent.length, 1); // the same facts are paid for once
  await ask(alliance, a, b);
  assert.match(words(), /Alliance note/);
  assert.doesNotMatch(words(), /Trust note/);
  await ask(cell, a, b);
  assert.match(words(), /Trust note/);
  assert.match(words(), /Alliance note/);
  fail = true;
  await trust("PUT", `/api/campaigns/${a}`, { ...CAMPAIGN, name: "Secret trust name", category: "Vitamin A", districts: ["DEMO_SAGARA"], start: "2027-05-11", end: "2027-05-14" });
  assert.equal((await ask(trust, a, b)).status, 502);
  fail = false;
  assert.equal((await ask(trust, a, b)).status, 200); // and a failure is not remembered
  assert.equal((await trust("GET", "/api/bootstrap")).json.adviceEnabled, true);
  assert.doesNotMatch(JSON.stringify((await network("GET", "/api/campaigns")).json), /Trust note|p1/);
});

test("in a merged bar the first campaign holds the others, each on its own days", () => {
  const v = (s, e, id = "v") => c(id, `2027-01-${s}`, `2027-01-${e}`), nest = (parts, s = "04", e = "10") => nestParts(parts, `2027-01-${s}`, `2027-01-${e}`).map((p) => [p.campaign.id, p.from, p.span, p.depth, p.label && [p.label.from, p.label.span]]);
  assert.deepEqual(nest([v("06", "08", "p"), v("04", "10")]), [["v", 0, 7, 0, [0, 2]], ["p", 2, 3, 1, [2, 3]]]); // inside
  assert.deepEqual(nest([v("04", "07"), v("05", "09", "p")], "04", "09"), [["v", 0, 4, 0, [0, 1]], ["p", 1, 5, 1, [1, 5]]]); // runs on past the end
  assert.deepEqual(nest([v("04", "10"), v("04", "10", "p")]), [["p", 0, 7, 0, null], ["v", 0, 7, 1, [0, 7]]]); // the same days: one name covers the other
  assert.deepEqual(nest([v("04", "05"), v("08", "10", "p")]), [["v", 0, 2, 0, [0, 2]], ["p", 4, 3, 1, [4, 3]]]); // with days between
  assert.deepEqual(nest([v("04", "10"), v("05", "07", "p"), v("06", "09", "q")]).map((p) => p[3]), [0, 1, 2]); // three deep
  const insets = (parts, s = "04", e = "10") => nestParts(parts, `2027-01-${s}`, `2027-01-${e}`).map((p) => p.inset);
  assert.deepEqual(insets([v("04", "10"), v("06", "08", "p")]), [0, 23]); // two campaigns: the second is about half as high
  assert.deepEqual(insets([v("04", "10"), v("05", "07", "p"), v("06", "09", "q")]), [0, 11.5, 23]); // three: in even steps
  assert.deepEqual(insets([v("04", "17"), v("05", "12", "p"), v("06", "09", "q")], "11", "17"), [0, 11.5]); // the same height in the next week
  assert.deepEqual(nest([v("01", "12"), v("11", "14", "p")], "11", "17"), [["v", 0, 2, 0, null], ["p", 0, 4, 1, [0, 4]]]); // the next week shows its own part
});

const FORUM = { name: "Village Health Forum", email: "forum@example.org", password: "river stones 9" };
const mailLink = (mail, page) => new RegExp(`http://localhost(/${page}\\?token=\\S+)`).exec(mail.text)[1];
const press = (call, path) => call("POST", path);

test("a partner can start before confirming the email; confirming turns on alerts and password resets", async (t) => {
  const { client, signedIn, store, inbox, base } = await start(t);
  const forum = client();
  await forum("POST", "/api/join", FORUM);
  let me = (await forum("GET", "/api/bootstrap")).json.org;
  assert.deepEqual([me.name, me.email, me.confirmed, me.contact.shared], ["Village Health Forum", "forum@example.org", false, 0]);
  assert.equal((await forum("POST", "/api/campaigns", CAMPAIGN)).status, 200);
  assert.match(inbox.at(-1).subject, /Confirm your email/);
  // Only coordinators see that it is not confirmed, and nobody else sees the address
  const cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust"), own = (r) => r.json.campaigns.find((x) => x.org === "Village Health Forum");
  assert.equal(own(await cell("GET", "/api/campaigns")).unconfirmed, true);
  assert.equal(own(await trust("GET", "/api/campaigns")).unconfirmed, undefined);
  for (const call of [client(), trust]) for (const at of ["/api/bootstrap", "/api/campaigns", "/api/overlaps", "/api/metrics", "/calendar.ics"]) assert.doesNotMatch((await call("GET", at)).text, /forum@example/);

  const link = mailLink(inbox.at(-1), "subscription");
  assert.match((await client()("GET", link)).text, /Confirm your email/);
  assert.equal((await forum("GET", "/api/bootstrap")).json.org.confirmed, false); // opening the link is not enough: mail scanners do that
  assert.match((await press(client(), `${link}&action=confirm`)).text, /Email confirmed/);
  assert.equal((await forum("GET", "/api/bootstrap")).json.org.confirmed, true);
  await new Promise((r) => setTimeout(r, 30));

  const say = (await client()("POST", "/api/forgot", { email: "Forum@Example.org" })).text;
  assert.equal((await client()("POST", "/api/forgot", { email: "nobody@example.org" })).text, say); // the same answer
  const reset = mailLink(inbox.findLast((m) => /new password/.test(m.subject)), "password");
  assert.match((await client()("GET", reset)).text, /Village Health Forum/);
  const choose = (password) => fetch(base + reset, { method: "POST", body: new URLSearchParams({ password }) }).then((x) => x.text());
  assert.match(await choose("12345678"), /too easy/);
  assert.match(await choose("green hills 7"), /Password changed/);
  assert.match(await choose("green hills 8"), /expired or was already used/);
  assert.equal((await forum("GET", "/api/bootstrap")).json.org, null); // signed out everywhere
  assert.equal((await client()("POST", "/api/login", { email: FORUM.email, password: FORUM.password })).status, 401);
  assert.equal((await client()("POST", "/api/login", { email: "FORUM@example.org", password: "green hills 7" })).status, 200);
  assert.equal((await client()("POST", "/api/login", { email: "village health forum", password: "green hills 7" })).status, 200); // the name works as well
  const kept = store.one("SELECT code, email FROM orgs WHERE name = ?", FORUM.name);
  assert.doesNotMatch(kept.code, /green|hills/);
});

test("alerts can stop while the email stays, and the address is shared only when its owner says so", async (t) => {
  const { client, signedIn, inbox, notifier } = await start(t);
  const forum = client(), network = await signedIn("Malaria Relief Network");
  await forum("POST", "/api/join", FORUM);
  await press(client(), `${mailLink(inbox.at(-1), "subscription")}&action=confirm`);
  await network("POST", "/api/contact", { email: "network@example.org" });
  await press(client(), `${mailLink(inbox.findLast((m) => m.to === "network@example.org"), "subscription")}&action=confirm`);
  await forum("POST", "/api/campaigns", CAMPAIGN);
  await network("POST", "/api/campaigns", { ...CAMPAIGN, category: "Bednet distribution", start: "2027-03-02", end: "2027-03-03" });
  await notifier.run();
  const told = inbox.filter((m) => m.to === "network@example.org").map((m) => m.text).join();
  assert.match(told, /Village Health Forum/); assert.doesNotMatch(told, /forum@example/);
  assert.equal((await forum("POST", "/api/contact", { email: "" })).status, 200);
  const me = (await forum("GET", "/api/bootstrap")).json.org;
  assert.deepEqual([me.contact, me.email, me.confirmed], [null, FORUM.email, true]);
});

test("changing the email or password needs the current password, and ends other sign-ins", async (t) => {
  const { client, signedIn, inbox } = await start(t);
  const forum = client(), colleague = client();
  await forum("POST", "/api/join", FORUM); await colleague("POST", "/api/login", FORUM);
  assert.equal((await client()("POST", "/api/account", { password: FORUM.password })).status, 401);
  assert.equal((await forum("POST", "/api/account", { email: "new@example.org", password: "wrong" })).status, 403);
  assert.equal((await forum("POST", "/api/account", { email: "new@example.org", next: "quiet river 5", password: FORUM.password })).status, 200);
  assert.equal(inbox.at(-1).to, "new@example.org");
  assert.equal((await forum("GET", "/api/bootstrap")).json.org.email, "new@example.org");
  assert.equal((await colleague("GET", "/api/bootstrap")).json.org, null);
  assert.equal((await client()("POST", "/api/login", { email: "new@example.org", password: "quiet river 5" })).status, 200);
  // An organisation from before there were emails signs in with its name, then adds one
  const trust = await signedIn("Child Health Trust");
  assert.equal((await trust("GET", "/api/bootstrap")).json.org.email, null);
  assert.equal((await trust("POST", "/api/account", { email: "new@example.org", password: "x" })).status, 403);
});

test("a coordinator gives a partner a new password, and frees an address that nobody confirmed", async (t) => {
  const { client, signedIn, inbox } = await start(t);
  const forum = client(), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust");
  await forum("POST", "/api/join", FORUM);
  assert.equal((await client()("GET", "/api/partners")).status, 401);
  assert.equal((await trust("GET", "/api/partners")).status, 403);
  const { partners } = (await cell("GET", "/api/partners")).json, p = partners.find((x) => x.name === FORUM.name);
  assert.ok(!partners.some((x) => ["HCM", "State Coordination Cell"].includes(x.name)) && !("code" in p));
  assert.equal((await trust("POST", "/api/partners", { id: p.id, action: "reset" })).status, 403);
  const { password } = (await cell("POST", "/api/partners", { id: p.id, action: "reset" })).json;
  assert.equal((await forum("GET", "/api/bootstrap")).json.org, null);
  assert.equal((await client()("POST", "/api/login", { email: FORUM.email, password })).status, 200);
  const link = mailLink(inbox.at(-1), "subscription");
  assert.equal((await cell("POST", "/api/partners", { id: p.id, action: "free" })).status, 200);
  assert.equal((await client()("GET", link)).status, 404); // the old link confirms nothing
  assert.equal((await client()("POST", "/api/join", { ...FORUM, name: "The real owner" })).status, 200);
  await press(client(), `${mailLink(inbox.at(-1), "subscription")}&action=confirm`);
  const owner = (await cell("GET", "/api/partners")).json.partners.find((x) => x.name === "The real owner");
  assert.equal((await cell("POST", "/api/partners", { id: owner.id, action: "free" })).status, 409);
});

test("a calendar from before passwords still opens, and its codes still work", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "cal-")); t.after(() => rmSync(dir, { recursive: true }));
  const file = path.join(dir, "old.db"), now = openStore(file), { code, id } = now.createOrg("Old Partner");
  now.run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES ('s','old@example.org',?,'tok',1)", `org:${id}`);
  now.run("DROP INDEX orgs_email"); for (const x of ["orgs DROP COLUMN email", "orgs DROP COLUMN confirmed", "subscribers DROP COLUMN shared"]) now.run(`ALTER TABLE ${x}`);
  now.close();
  const store = openStore(file); t.after(() => store.close());
  assert.equal(store.signIn("old partner", code).org.name, "Old Partner");
  assert.equal(store.one("SELECT shared FROM subscribers").shared, 1);
  store.setEmail(id, "old@example.org"); // already confirmed for alerts
  assert.equal(store.account(id).confirmed, 1);
});

test("a forgotten password can be reset before the email is confirmed, and that confirms it", async (t) => {
  const { client, inbox, base, signedIn } = await start(t), ask = (email) => client()("POST", "/api/forgot", { email });
  const reset = (link) => fetch(base + link, { method: "POST", body: new URLSearchParams({ password: "green hills 7" }) }).then((r) => r.text());
  await client()("POST", "/api/join", FORUM);
  const before = inbox.length;
  assert.equal((await ask("nobody@example.org")).status, 200);
  assert.equal(inbox.length, before);
  await ask(FORUM.email);
  const link = mailLink(inbox.at(-1), "password"), cell = await signedIn("State Coordination Cell"), state = async () => (await cell("GET", "/api/partners")).json.partners.find((p) => p.name === FORUM.name).confirmed;
  await client()("GET", link);
  assert.equal(await state(), false); // only opening it proves nothing
  assert.match(await reset(link), /Password changed/);
  assert.equal(await state(), true);
  const forum = client();
  assert.equal((await forum("POST", "/api/login", { email: FORUM.email, password: "green hills 7" })).status, 200);
  assert.equal((await forum("GET", "/api/bootstrap")).json.org.contact.confirmed, 1); // alerts start as well
  // A link that was asked for before the email changed must not work any more
  await ask(FORUM.email);
  const old = mailLink(inbox.findLast((m) => /new password/.test(m.subject)), "password");
  await forum("POST", "/api/account", { email: "new@example.org", password: "green hills 7" });
  assert.match(await reset(old), /expired or was already used/);
});

test("every week of the month is equally tall, and together they fit the window", () => {
  const dates = 30.6, least = 20.4, most = 24;
  for (const weeks of [4, 5, 6]) for (let all = weeks * Math.ceil(dates + least); all < 1400; all += 7) {
    const { height, lanes, bar } = equalWeeks(weeks, all, dates, least, most);
    assert.ok(height * weeks <= all && height * weeks > all - weeks, `${weeks} weeks in ${all}`);
    assert.ok(lanes >= 1 && bar >= least && bar <= most && dates + lanes * bar <= height + 0.01);
  }
  assert.deepEqual([365, 660].map((all) => equalWeeks(5, all, dates, least, most).lanes), [2, 4]); // a small laptop, a large screen
});

test("an emergency alert reaches a district once, stays in sight until it ends, and only coordinators send it", async (t) => {
  const { store, inbox, client, signedIn } = await start(t), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust"), guest = client();
  const district = "DEMO_BELUR", body = { kind: "outbreak", title: "Suspected  cholera", districts: [district], message: "Report to the district office today." };
  for (const [call, status] of [[guest, 401], [trust, 403]]) for (const path of ["", "/reach", "/x/end"]) assert.equal((await call("POST", `/api/emergencies${path}`, body)).status, status);
  for (const wrong of [{ kind: "war" }, { title: " " }, { message: "" }, { districts: [] }, { districts: ["NOWHERE"] }]) assert.equal((await cell("POST", "/api/emergencies", { ...body, ...wrong })).status, 400);
  const here = store.workers().filter((w) => w.district === district);
  assert.ok(here.length > 1);
  store.run("UPDATE workers SET email = 'worker@example.org' WHERE id IN (?, ?)", here[0].id, here[1].id); // two people, one shared address
  const trustId = store.one("SELECT id FROM orgs WHERE name = 'Child Health Trust'").id;
  store.follow("trust@example.org", `org:${trustId}`); store.follow("officer@example.org", district); store.follow("WORKER@example.org", district); store.follow("elsewhere@example.org", "DEMO_SAGARA");
  const reach = await cell("POST", "/api/emergencies/reach", { districts: [district] });
  assert.deepEqual([reach.json.workers, reach.json.workersWithEmail, reach.json.addresses, reach.json.organisations.includes("Child Health Trust"), reach.text.includes("@")], [here.length, 2, 3, true, false]);
  inbox.length = 0;
  const sent = (await cell("POST", "/api/emergencies", body)).json, mail = inbox.filter((m) => /^EMERGENCY/.test(m.subject));
  assert.deepEqual([sent.workers, sent.emailed, sent.failed], [here.length, 3, 0]);
  assert.deepEqual(mail.map((m) => m.to).sort(), ["officer@example.org", "trust@example.org", "worker@example.org"]);
  assert.equal(mail[0].subject, "EMERGENCY: Suspected cholera, Belur North");
  assert.match(mail.find((m) => m.to === "trust@example.org").text, /You have a campaign there soon[\s\S]*Vitamin A round 1/);
  assert.doesNotMatch(mail.find((m) => m.to === "worker@example.org").text, /You have a campaign/);
  assert.equal((await cell("POST", "/api/emergencies", body)).status, 409);
  const seen = async (call) => (await call("GET", "/api/bootstrap")).json.emergencies[0];
  assert.deepEqual([(await seen(guest)).title, (await seen(guest)).message, (await seen(trust)).message, (await seen(trust)).workers, (await seen(cell)).workers], ["Suspected cholera", undefined, body.message, undefined, here.length]);
  assert.equal((await trust("POST", `/api/emergencies/${sent.id}/end`, {})).status, 403);
  inbox.length = 0;
  assert.equal((await cell("POST", `/api/emergencies/${sent.id}/end`, { tell: true })).json.emailed, 3);
  assert.match(inbox[0].subject, /^Over: Suspected cholera/);
  assert.equal(await seen(guest), undefined);
  assert.equal((await cell("POST", `/api/emergencies/${sent.id}/end`, {})).status, 404);
});

test("the notice is on top only for those it concerns, and an organisation can close it for itself", async (t) => {
  const { store, client, signedIn } = await start(t), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network"), guest = client();
  const own = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, districts: ["DEMO_KAVERI"], start: "2027-01-10", end: "2027-01-12" })).json, far = await network("POST", "/api/campaigns", { ...CAMPAIGN, name: "Far away", districts: ["DEMO_KAVERI"], start: "2027-06-10", end: "2027-06-12" });
  assert.equal(far.status, 200);
  store.run("UPDATE campaigns SET status = 'cancelled' WHERE org_id IN (SELECT id FROM orgs WHERE role = 'partner') AND name NOT IN ('Far away', 'New round')");
  const { id } = (await cell("POST", "/api/emergencies", { kind: "flood", title: "Flood", districts: ["DEMO_KAVERI"], message: "Stay safe" })).json;
  const top = async (call) => (await call("GET", "/api/bootstrap")).json.emergencies[0].onTop, all = async () => [await top(cell), await top(trust), await top(network), await top(guest)];
  assert.deepEqual(await all(), [true, true, false, false]); // the other campaign starts too late to matter
  for (const [call, status] of [[guest, 401], [cell, 400]]) assert.equal((await call("POST", `/api/emergencies/${id}/close`, {})).status, status);
  assert.equal((await trust("POST", `/api/emergencies/${id}/close`, {})).status, 200);
  assert.deepEqual(await all(), [true, false, false, false]);
  const change = (body, call = cell) => call("POST", `/api/emergencies/${id}/change`, body);
  assert.deepEqual([(await change({ message: "x" }, trust)).status, (await change({})).status, (await change({ until: "2026-12-21" })).status, (await change({ until: "2028-01-01" })).status, (await change({ message: " " })).status], [403, 400, 400, 400, 400]);
  assert.equal((await change({ until: "2026-12-30" })).status, 200);
  assert.equal(await top(trust), false); // an earlier last day is no news
  assert.equal((await change({ until: "2027-01-20" })).status, 200);
  assert.equal(await top(trust), true);
  const campaign = store.campaigns().find((x) => x.name === CAMPAIGN.name && x.org === "Child Health Trust");
  assert.equal((await trust("PUT", `/api/campaigns/${campaign.id}`, { ...CAMPAIGN, districts: ["DEMO_KAVERI"], start: "2027-01-10", end: "2027-01-12", status: "cancelled" })).status, 200);
  assert.equal(await top(trust), false);
  assert.ok(own);
});

test("an alert goes away on its last day, after a reminder, and the news that it is over reaches everyone who was warned", async (t) => {
  const { store, inbox, signedIn } = await start(t), cell = await signedIn("State Coordination Cell");
  const orgId = (name) => store.one("SELECT id FROM orgs WHERE name = ?", name).id;
  store.run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES ('t','trust@example.org',?,'tt',1), ('s','cell@example.org',?,'ts',1)", `org:${orgId("Child Health Trust")}`, `org:${orgId("State Coordination Cell")}`);
  store.follow("officer@example.org", "DEMO_SAGARA");
  const send = (body = {}) => cell("POST", "/api/emergencies", { kind: "outbreak", title: "Suspected cholera", districts: ["DEMO_BELUR"], message: "Report today", ...body }), to = (word) => inbox.filter((m) => m.subject.startsWith(word)).map((m) => m.to).sort();
  for (const until of ["2026-12-21", "2027-03-23", "soon", ""]) assert.equal((await send({ until })).status, 400);
  const { id } = (await send()).json, open = () => store.emergencies("2026-12-22")[0];
  assert.deepEqual([open().until, to("EMERGENCY")], ["2027-01-05", ["trust@example.org"]]);
  assert.deepEqual([store.emergencies("2027-01-05").length, store.emergencies("2027-01-06").length], [1, 0]);
  // More districts: only whoever is new gets the alert. A new message: those already warned, when the coordinator wants it
  const reach = (await cell("POST", "/api/emergencies/reach", { id, districts: ["DEMO_SAGARA"] })).json;
  assert.deepEqual(reach, { fresh: 1, told: 1 });
  inbox.length = 0;
  assert.equal((await cell("POST", `/api/emergencies/${id}/change`, { districts: ["DEMO_SAGARA"], message: "Boil water", tell: true })).json.emailed, 2);
  assert.deepEqual([to("EMERGENCY:"), to("EMERGENCY, new message"), open().districts], [["officer@example.org"], ["trust@example.org"], ["DEMO_BELUR", "DEMO_SAGARA"]]);
  // Someone who cancelled every campaign since was still warned, so hears that it is over
  store.run("UPDATE campaigns SET status = 'cancelled' WHERE org_id = ?", orgId("Child Health Trust"));
  inbox.length = 0;
  assert.equal((await cell("POST", `/api/emergencies/${id}/end`, { tell: true })).json.emailed, 2);
  assert.deepEqual(to("Over"), ["officer@example.org", "trust@example.org"]);
  assert.equal(store.all("SELECT * FROM emergency_told").length, 0);
  // The reminder: a day later than the 22nd, two days before the last day, once
  const later = (day) => createNotifier({ store, mailer: { sendMail: async (m) => { inbox.push(m); } }, from: "c@example.org", publicUrl: "http://localhost", windowDays: 7, today: () => day });
  await send({ title: "Flood", until: "2026-12-28" });
  await send({ title: "Storm", until: "2026-12-23" }); // chosen a moment ago, so nobody is reminded
  await later("2026-12-22").run();
  await later("2026-12-25").remindEmergencies();
  assert.equal(to("Still an emergency").length, 0);
  await later("2026-12-26").run(); await later("2026-12-27").remindEmergencies();
  assert.deepEqual(to("Still an emergency"), ["cell@example.org"]);
  assert.match(inbox.find((m) => /^Still an emergency\? Flood shows until 28 Dec 2026/.test(m.subject)).text, /does not mean that the emergency is over/);
  await later("2026-12-29").remindEmergencies();
  assert.equal(store.all("SELECT * FROM emergency_told").length, 0);
});

test("districts keep their names when HCM sends only codes", () => {
  const store = openStore(":memory:"), read = () => store.districts().map((d) => [d.code, d.name, d.state]);
  store.saveDistricts([{ code: "D1", name: "D1", state: "S" }]);
  store.saveDistricts([{ code: "D1", name: "Ashwati", state: "West" }]);
  store.saveDistricts([{ code: "D1", name: "D1", state: "S" }]);
  assert.deepEqual(read(), [["D1", "Ashwati", "West"]]);
  store.saveDistricts([{ code: "D1", name: "Ashwati Town", state: "West" }]);
  assert.deepEqual(read(), [["D1", "Ashwati Town", "West"]]);
});

test("alerts from before the last day existed get two weeks", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "calendar-")), file = path.join(dir, "old.db");
  try {
    const old = openStore(file);
    old.addEmergency({ kind: "flood", title: "Flood", districts: ["D1"], message: "m", by: "Cell", until: "2027-01-01" });
    ["until", "changed", "reminded"].forEach((name) => old.run(`ALTER TABLE emergencies DROP COLUMN ${name}`));
    const [e] = openStore(file).emergencies("2020-01-01");
    assert.ok(Math.abs(Date.parse(e.until) - Date.now() - 14 * 86400000) < 2 * 86400000);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an emergency alert still shows when email is off", async (t) => {
  const { signedIn } = await start(t, { mail: false }), cell = await signedIn("State Coordination Cell");
  const r = await cell("POST", "/api/emergencies", { kind: "flood", title: "Flood", districts: ["DEMO_SAGARA"], message: "Stay safe" });
  assert.deepEqual([r.status, r.json.emailed, r.json.failed], [200, 0, 0]);
  assert.equal((await cell("GET", "/api/bootstrap")).json.emergencies.length, 1);
});

/* ---------- moved dates and the report ---------- */
const addDay = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

test("moved dates are kept with their reason, and only the owner and coordinators see them", async (t) => {
  const { store, client, signedIn } = await start(t), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network"), guest = client();
  const { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json, seen = async (call, x = id) => (await call("GET", "/api/campaigns")).json.campaigns.find((c) => c.id === x).moves;
  const move = (n, moveReason) => trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, start: addDay(CAMPAIGN.start, n), end: addDay(CAMPAIGN.end, n), moveReason });
  await move(5, "Vaccines arrive late"); await move(6);
  const [only, ...rest] = await seen(trust);
  assert.deepEqual([rest.length, only.from, only.to, only.reason], [0, ["2027-03-01", "2027-03-04"], ["2027-03-07", "2027-03-10"], "Vaccines arrive late"]);
  assert.equal((await seen(cell)).length, 1);
  for (const call of [guest, network]) assert.equal(await seen(call), undefined);
  await move(0); // a mistake, taken back at once
  assert.equal(await seen(trust), undefined);
  await move(5, "Vaccines arrive late");
  store.run("UPDATE date_changes SET at = at - 7200000");
  await move(9, "Elections");
  assert.deepEqual((await seen(trust)).map((m) => m.reason), ["Vaccines arrive late", "Elections"]);
  const hcm = store.campaigns().find((x) => x.source === "HCM");
  store.saveCampaign(hcm.orgId, { ...hcm, start: addDay(hcm.start, 9), end: addDay(hcm.end, 9) }); // HCM is read, with new dates
  assert.deepEqual((await seen(cell, hcm.id))[0].from, [hcm.start, hcm.end]);
});

test("a finished campaign has a report, for its organisation and coordinators only", async (t) => {
  const { store, client, signedIn } = await start(t), cell = await signedIn("State Coordination Cell"), trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  const { id } = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, name: "Old round", start: "2026-11-02", end: "2026-11-05", status: "completed" })).json, report = (call, x = id) => call("GET", `/api/campaigns/${x}/report`);
  await trust("POST", `/api/campaigns/${id}/results`, { rows: [{ district: "DEMO_SAGARA", target: 800, reached: 600, missed: "Hill villages" }], cause: "transport", note: "No cars", worked: "Market posts", shared: 0 });
  const { json } = await report(trust);
  assert.deepEqual([json.outcome.percent, json.outcome.rows[0].cover, json.cause, json.worked, json.first], [75, null, "Transport", "Market posts", ["2026-11-02", "2026-11-05"]]);
  for (const [call, status] of [[cell, 200], [network, 403], [client(), 401]]) assert.equal((await report(call)).status, status);
  const next = (await trust("POST", "/api/campaigns", CAMPAIGN)).json.id;
  assert.equal((await report(trust, next)).status, 409);
  store.run("UPDATE past_results SET covered_by = ? WHERE campaign_id = ?", next, id);
  assert.equal((await report(trust)).json.outcome.rows[0].cover.id, next);
});

test("the special search holds date changes only for those who may see them", async (t) => {
  const { client, signedIn } = await start(t, { readQuestion: async () => ({ kind: "search" }), writeQuery: async () => ({ possible: "yes", sql: "SELECT c.name, d.reason FROM campaigns c LEFT JOIN date_changes d USING (campaign_id) WHERE c.name = 'New round'", meaning: "Moved" }) });
  const trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network"), { id } = (await trust("POST", "/api/campaigns", CAMPAIGN)).json;
  await trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, end: "2027-03-06", moveReason: "Heavy rain" });
  const cells = async (call) => (await call("POST", "/api/ask", { question: "Why did the new round move?" })).text;
  assert.match(await cells(trust), /Heavy rain/);
  for (const call of [client(), network]) assert.doesNotMatch(await cells(call), /Heavy rain/);
});
