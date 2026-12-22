import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../app.js";
import { districtFinder, parseCsv, readCampaignCsv, readDate } from "../lib/csv.js";
import { applyHcm, fetchHcm, fromHcm } from "../lib/hcm.js";
import { buildIcs, fold } from "../lib/ics.js";
import { createNotifier } from "../lib/notify.js";
import { findOverlaps, suggestClearDates } from "../lib/overlaps.js";
import { openStore } from "../lib/store.js";
import { seed } from "../seed/seed.js";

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

const start = async (t, { mail = true } = {}) => {
  const store = openStore(":memory:");
  const orgs = await seed(store, { today: TODAY });
  const inbox = [];
  const config = { timeZone: "Asia/Kolkata", windowDays: 7, publicUrl: "http://localhost" };
  const mailer = mail ? { sendMail: async (m) => { inbox.push(m); } } : null;
  const notifier = createNotifier({ store, mailer, from: "calendar@example.org", publicUrl: config.publicUrl, windowDays: 7, today: () => TODAY });
  const server = createApp({ store, notifier, config, now: () => NOW });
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
  return { store, inbox, notifier, client, signedIn };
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
  const joined = await call("POST", "/api/join", { name: "Village Health Forum" });
  assert.equal(joined.json.code.length, 12);
  assert.match(joined.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.equal((await call("POST", "/api/campaigns", CAMPAIGN)).status, 200);
  assert.equal((await call("POST", "/api/join", { name: "village health FORUM" })).status, 409);
  assert.equal((await call("POST", "/api/join", { name: "hcm" })).status, 409);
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

test("only the two organisations or a coordinator decide an overlap; the decision counts as acted on", async (t) => {
  const { client, signedIn } = await start(t);
  const { campaigns } = (await client()("GET", "/api/campaigns")).json;
  const trustId = campaigns.find((x) => x.org === "Child Health Trust").orgId;
  const owner = (id) => campaigns.find((x) => x.id === id).orgId;
  const clash = (await client()("GET", "/api/overlaps")).json.overlaps.find((o) => o.type === "clash" && ![owner(o.a), owner(o.b)].includes(trustId));
  const body = { key: clash.key, decision: "clash", note: "Dates will move" };
  assert.equal((await (await signedIn("Child Health Trust"))("POST", "/api/overlaps/decision", body)).status, 403);
  assert.equal((await (await signedIn("State Coordination Cell"))("POST", "/api/overlaps/decision", body)).status, 200);
  assert.equal((await client()("GET", "/api/metrics")).json.overlapsActedBeforeStart, 1);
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
  store.run("INSERT INTO subscribers VALUES ('s','o@example.org','DEMO_CHANDRA','tok',1)");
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
