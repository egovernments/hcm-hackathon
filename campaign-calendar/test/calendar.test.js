import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { createApp } from "../app.js";
import { readForm, replyTo } from "../lib/ask.js";
import { createReader } from "../lib/claude.js";
import { momentInZone } from "../lib/dates.js";
import { districtFinder, parseCsv, readCampaignCsv, readDate } from "../lib/csv.js";
import { applyHcm, createHcmDraft, fetchHcm, fromHcm } from "../lib/hcm.js";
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

const start = async (t, { readQuestion = null, createDraft = null, mail = true } = {}) => {
  const store = openStore(":memory:");
  const orgs = await seed(store, { today: TODAY });
  const inbox = [];
  const config = { timeZone: "Asia/Kolkata", windowDays: 7, publicUrl: "http://localhost" };
  const mailer = mail ? { sendMail: async (m) => { inbox.push(m); } } : null;
  const notifier = createNotifier({ store, mailer, from: "calendar@example.org", publicUrl: config.publicUrl, windowDays: 7, today: () => TODAY });
  const server = createApp({ store, notifier, config, readQuestion, createDraft, now: () => NOW });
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
  return { store, inbox, notifier, client, signedIn, base };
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

test("an organisation is told about overlaps and about decisions by others, once it confirms its contact", async (t) => {
  const { signedIn, client, inbox, notifier } = await start(t);
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const trust = await signedIn("Child Health Trust"), network = await signedIn("Malaria Relief Network");
  assert.equal((await client()("POST", "/api/contact", { email: "a@example.org" })).status, 401);
  const confirm = async (call, email) => {
    assert.equal((await call("POST", "/api/contact", { email })).status, 200);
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
  assert.match(inbox.at(-1).subject, /This week: \d+ campaign overlaps? without a decision/);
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
  const { base } = await start(t);
  const child = spawn(process.execPath, [new URL("../mcp.js", import.meta.url).pathname], { env: { ...process.env, CALENDAR_URL: base } });
  t.after(() => child.kill());
  let id = 0, buffer = "";
  const waiting = new Map();
  child.stdout.on("data", (d) => { buffer += d; const lines = buffer.split("\n"); buffer = lines.pop(); lines.map((l) => JSON.parse(l)).forEach((m) => waiting.get(m.id)(m)); });
  const ask = (method, params) => new Promise((resolve) => { waiting.set(++id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
  const use = async (name, args) => (await ask("tools/call", { name, arguments: args })).result;
  assert.equal((await ask("initialize", {})).result.serverInfo.name, "campaign-calendar");
  assert.equal((await ask("tools/list")).result.tools.length, 2);
  const coming = JSON.parse((await use("whats_coming", { district: "ashwati" })).content[0].text);
  assert.ok(coming.campaigns.some((x) => x.source === "HCM") && coming.overlaps.length);
  const checked = JSON.parse((await use("check_dates", { district: "Ashwati", category: "Polio", start: "2027-01-22", end: "2027-01-24" })).content[0].text);
  assert.ok(checked.overlaps.length && checked.suggestion.start);
  assert.match((await use("whats_coming", { district: "Atlantis" })).content[0].text, /Known districts: Ashwati/);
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
  assert.deepEqual(clear.next[0].add, { districts: ["D1"], start: "2027-01-22", end: "2027-01-24", category: "Vitamin A" });
  assert.ok(!replyTo(taken.form, context, [other]).next.some((s) => JSON.stringify(s.form) === JSON.stringify(other)));
  assert.match(say({ check: "dates", district: "D1", start: "2026-12-01" }).answers[0].text, /have passed/);
  assert.match(say({ check: "free", district: "D1", start: "2027-02-01", days: 3 }).answers[0].text, /13 Feb 2027 to 15 Feb 2027/);
  assert.deepEqual(say({ check: "coming", district: "D1" }).answers[0].rows.map((r) => r.ids[0]), ["a", "b"]);
  assert.equal(say({ check: "coming", district: "D2", ...{ start: "2027-01-01", end: "2027-01-31" } }).next[0].label, "What about February 2027?");
  assert.match(say({ check: "overlaps", only: "combine" }).answers[0].text, /1 chance to combine. 1 still needs a decision/);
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
  assert.match(replyTo(one({ check: "overlaps", open: true }), context).answers[0].text, /1 overlap without a decision/);
  assert.equal(replyTo(lost, { ...context, campaigns: [], overlaps: [] }).next.length, 3);
});

test("asking to add a campaign opens the form with what was said, and saves nothing", () => {
  const context = { ...askRules, campaigns: [c("a", "2027-03-02", "2027-03-03")], overlaps: [], windowDays: 7, nameOf: (code) => districts.find((d) => d.code === code).name, here: null };
  const add = (...checks) => replyTo(readForm({ kind: "add", checks }, context), context);
  const empty = add();
  assert.deepEqual([empty.next[0].label, empty.next[0].add], ["Add a campaign", {}]);
  assert.ok(empty.next.length > 1);
  const full = add({ check: "dates", district: "ashwati", start: "2027-03-01", end: "2027-03-03", category: "polio" });
  assert.deepEqual(full.next[0].add, { districts: ["D1"], start: "2027-03-01", end: "2027-03-03", category: "Polio" });
  assert.match(full.answers[0].text, /1 campaign on these dates/);
  assert.match(full.next[1].label, /^Use .* instead$/);
  assert.deepEqual(readForm(full.form, context), full.form); // the browser sends it back
  assert.deepEqual(add({ district: "Atlantis", start: "2026-01-01", end: "x", category: null }).next[0].add, {}); // unusable details are left out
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

/** Answers like HCM: a boundary tree, project types, and campaigns whose names are unique while they are drafts. */
const standInHcm = async (t) => {
  const hcm = { campaigns: [], created: 0, loseAnswer: false, down: false, types: ["Bednet", "POLIO"] };
  const node = (code, boundaryType, children = []) => ({ code, boundaryType, children });
  const tree = [node("IN", "Country", [node("ST", "State", [node("DEMO_SAGARA", "LGA", [node("W1", "Ward")]), node("DEMO_ASHWATI", "LGA")])])];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const path = req.url.split("?")[0], reply = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (hcm.down) return reply(503, {});
    if (path === "/user/oauth/token") return reply(200, { access_token: "t", UserRequest: {} });
    const body = JSON.parse(raw), c = body.CampaignDetails;
    if (path.includes("boundary-relationships")) return reply(200, { TenantBoundary: [{ boundary: tree }] });
    if (path.includes("localization")) return reply(200, { messages: [] });
    if (path.includes("mdms")) return reply(200, { mdms: hcm.types.map((code) => ({ isActive: true, data: { code, beneficiaryType: code === "Bednet" ? "HOUSEHOLD" : "INDIVIDUAL" } })) });
    if (path.endsWith("/search")) return reply(200, { CampaignDetails: hcm.campaigns.filter((x) => x.isActive && (!c.campaignName || x.campaignName === c.campaignName)) });
    if (hcm.campaigns.some((x) => x.isActive && x.status === "drafted" && x.campaignName === c.campaignName)) return reply(400, { Errors: [{ code: "CAMPAIGN_NAME_ERROR" }] });
    const made = { ...c, id: `id-${++hcm.created}`, campaignNumber: `CMP-${hcm.created}`, status: "drafted" };
    hcm.campaigns.push(made);
    return hcm.loseAnswer ? reply(504, {}) : reply(200, { CampaignDetails: made });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const settings = { baseUrl: `http://127.0.0.1:${server.address().port}`, tenantId: "t", username: "u", password: "p", hierarchyType: "ADMIN", districtLevel: "LGA" };
  return Object.assign(hcm, { settings, createDraft: (campaign) => createHcmDraft(campaign, "Asia/Kolkata", settings) });
};
/** A partner campaign that a coordinator can turn into a draft, and a way to read HCM again. */
const draftSetup = async (t) => {
  const hcm = await standInHcm(t);
  const app = await start(t, { createDraft: hcm.createDraft });
  const trust = await app.signedIn("Child Health Trust"), cell = await app.signedIn("State Coordination Cell"), network = await app.signedIn("Malaria Relief Network");
  const { id } = (await trust("POST", "/api/campaigns", { ...CAMPAIGN, name: "Polio round 2", status: "confirmed", source: "DHIS2" })).json;
  const act = (call, action, reason) => call("POST", `/api/campaigns/${id}/hcm`, { action, reason });
  const seen = async (call = trust) => (await call("GET", "/api/campaigns")).json.campaigns.find((x) => x.id === id);
  const missing = new Set();
  const sync = async (extra = {}) => applyHcm(app.store, await fetchHcm(hcm.settings), { timeZone: "Asia/Kolkata", districtLevel: "LGA", missing, ...extra });
  return { ...app, hcm, trust, cell, network, id, act, seen, sync };
};

test("a day in HCM starts and ends in the calendar's time zone", () => {
  assert.equal(new Date(momentInZone("2027-03-01", "00:00:00", "Asia/Kolkata")).toISOString(), "2027-02-28T18:30:00.000Z");
  assert.equal(new Date(momentInZone("2027-03-01", "23:59:59", "America/Lima")).toISOString(), "2027-03-02T04:59:59.000Z");
});

test("a partner asks, a coordinator creates the draft, and the calendar keeps one campaign that follows HCM", async (t) => {
  const { hcm, trust, cell, network, client, id, act, seen, sync, store } = await draftSetup(t);
  await sync(); // the example HCM campaigns are not in this HCM
  assert.deepEqual([(await seen()).hcm.status, (await seen()).hcm.problem], [null, null]);
  assert.equal((await seen(network)).hcm, undefined);
  assert.equal((await act(network, "ask")).status, 403);
  assert.equal((await act(client(), "ask")).status, 401);
  assert.equal((await act(cell, "create")).status, 409); // nobody asked
  assert.equal((await act(trust, "ask")).status, 200);
  assert.equal((await act(trust, "create")).status, 403);
  assert.equal((await seen(cell)).hcm.status, "asked");

  const both = await Promise.all([act(cell, "create"), act(cell, "create")]); // pressed twice
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(hcm.created, 1);
  const [sent] = hcm.campaigns;
  assert.deepEqual([sent.action, sent.projectType, sent.additionalDetails.beneficiaryType], ["draft", "POLIO", "INDIVIDUAL"]);
  assert.deepEqual(sent.boundaries.map((b) => [b.code, b.type, b.isRoot, b.parent, b.includeAllChildren]), [["IN", "Country", true, undefined, false], ["ST", "State", false, "IN", false], ["DEMO_SAGARA", "LGA", false, "ST", true]]);

  const now = await seen(client());
  assert.deepEqual([now.inHcm, now.org, now.source, now.status, now.hcm], ["CMP-1", "Child Health Trust", "DHIS2", "planned", undefined]);
  assert.match((await trust("PUT", `/api/campaigns/${id}`, CAMPAIGN)).json.message, /now in HCM/);
  const link = (microplan, call = trust, more = {}) => call("PUT", `/api/campaigns/${id}`, { microplan, ...more });
  assert.equal((await link("https://plan.example.org/a")).status, 200); // the one thing HCM does not hold
  assert.equal((await link("http://plan.example.org")).status, 400);
  assert.equal((await link("https://other.example.org", network)).status, 403);
  assert.equal((await link("https://plan.example.org/b", trust, { name: "Other" })).status, 409);
  assert.deepEqual([(await seen()).microplan, (await seen()).name, (await seen(client())).microplan], ["https://plan.example.org/a", "Polio round 2", undefined]);
  Object.assign(sent, { startDate: Date.UTC(2027, 2, 8), endDate: Date.UTC(2027, 2, 9), status: "created" });
  await sync({ exclude: /polio/i }); // a linked campaign is never hidden
  assert.deepEqual([(await seen()).start, (await seen()).end, (await seen()).status], ["2027-03-08", "2027-03-09", "confirmed"]);
  assert.equal((await seen()).microplan, "https://plan.example.org/a"); // reading HCM keeps it
  await link("");
  assert.equal((await seen()).microplan, undefined);
  assert.equal(store.campaigns().filter((x) => x.name === "Polio round 2").length, 1);
});

test("a draft removed in HCM gives the partner's entry back; a started campaign is cancelled", async (t) => {
  const { hcm, trust, cell, id, act, seen, sync } = await draftSetup(t);
  await act(trust, "ask"); await act(cell, "create");
  Object.assign(hcm.campaigns[0], { startDate: Date.UTC(2027, 2, 8), endDate: Date.UTC(2027, 2, 9) });
  await sync();
  hcm.campaigns[0].isActive = false;
  await sync();
  assert.equal((await seen()).inHcm, "CMP-1"); // one missing read is not enough
  await sync();
  const back = await seen();
  assert.deepEqual([back.inHcm, back.start, back.end, back.status, back.hcm.status], [null, "2027-03-01", "2027-03-04", "confirmed", "returned"]);
  assert.equal((await trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, name: "Polio round 2" })).status, 200);

  await act(trust, "ask"); await act(cell, "create");
  hcm.campaigns[1].status = "created";
  await sync();
  hcm.campaigns[1].isActive = false;
  await sync(); await sync();
  assert.deepEqual([(await seen()).status, (await seen()).inHcm], ["cancelled", null]);
});

test("when HCM fails or says no, nothing changes here, and trying again never makes a second draft", async (t) => {
  t.mock.method(console, "error", () => {});
  const { hcm, trust, cell, act, seen } = await draftSetup(t);
  await act(trust, "ask");
  hcm.down = true;
  assert.equal((await act(cell, "create")).status, 502);
  assert.equal((await seen()).hcm.status, "asked");
  hcm.down = false; hcm.types = ["Bednet"];
  assert.match((await act(cell, "create")).json.message, /not set up for Polio/);
  hcm.types = ["POLIO"]; hcm.campaigns.push({ campaignName: "Polio round 2", isActive: true, status: "drafted" });
  assert.match((await act(cell, "create")).json.message, /already has a campaign called/);
  hcm.campaigns.length = 0; hcm.loseAnswer = true; // created, but the answer never arrived
  assert.equal((await act(cell, "create")).status, 502);
  hcm.loseAnswer = false;
  assert.equal((await act(cell, "create")).json.reference, "CMP-1");
  assert.equal(hcm.created, 1);
});

test("a draft is offered only for campaigns HCM can take, and a request can be withdrawn or declined", async (t) => {
  const { trust, cell, id, act, seen } = await draftSetup(t);
  const change = (changes) => trust("PUT", `/api/campaigns/${id}`, { ...CAMPAIGN, name: "Polio round 2", ...changes });
  await change({ category: "Vitamin A" });
  assert.equal((await seen()).hcm, undefined);
  assert.match((await act(trust, "ask")).json.message, /no campaign type for Vitamin A/);
  await change({ start: TODAY });
  assert.match((await act(trust, "ask")).json.message, /after today/);
  await change({ end: CAMPAIGN.start });
  assert.match((await seen()).hcm.problem, /after the start/);
  await change({});
  await act(trust, "ask"); await act(trust, "withdraw");
  assert.equal((await seen()).hcm.status, null);
  await act(trust, "ask");
  assert.equal((await act(cell, "decline", " ")).status, 400);
  await act(cell, "decline", "Use the state plan");
  assert.deepEqual([(await seen()).hcm.status, (await seen()).hcm.reason], ["declined", "Use the state plan"]);
  assert.equal((await act(trust, "ask")).status, 200);
});

test("a joint round and an import survive the move to HCM, and both sides hear about the draft", async (t) => {
  const { hcm, inbox, notifier, trust, cell, network, id, act, seen, store } = await draftSetup(t);
  const contact = async (call, email) => {
    await call("POST", "/api/contact", { email });
    await call("POST", `${/http:\/\/localhost(\/subscription\?token=\S+)/.exec(inbox.findLast((m) => m.to === email).text)[1]}&action=confirm`);
  };
  await contact(trust, "trust@example.org"); await contact(cell, "cell@example.org");
  const { id: other } = (await network("POST", "/api/campaigns", { ...CAMPAIGN, name: "Nets", category: "Bednet distribution" })).json;
  const key = [id, other].sort().join("|");
  assert.equal((await trust("POST", "/api/rounds", { key, districts: ["DEMO_SAGARA"], shared: ["visit"], start: "2027-03-01", end: "2027-03-04", lead: store.one("SELECT org_id FROM campaigns WHERE id = ?", id).org_id, replyBy: "2027-01-10" })).status, 200);
  const csv = `reference,name,category,districts,start_date,end_date\n${store.one("SELECT reference FROM campaigns WHERE id = ?", id).reference},Old name,Polio,DEMO_SAGARA,2027-04-01,2027-04-02`;
  await act(trust, "ask"); await notifier.run();
  assert.match(inbox.findLast((m) => m.to === "cell@example.org").text, /Child Health Trust asks for a draft of Polio round 2 in HCM/);
  await act(cell, "create"); await notifier.run();
  assert.match(inbox.findLast((m) => m.to === "trust@example.org").text, /State Coordination Cell created a draft .*: CMP-1/);
  assert.equal(hcm.campaigns.length, 1);
  assert.equal((await trust("POST", "/api/import", { csv, save: true })).json.unchanged, 1);
  assert.equal((await seen()).name, "Polio round 2");
  const round = (await trust("GET", "/api/rounds")).json.rounds.at(-1);
  assert.equal((await network("POST", `/api/rounds/${round.id}/answer`, { answer: "yes" })).json.status, "agreed");
});

test("if HCM is read before the draft is linked, the extra copy goes away", () => {
  const store = openStore(":memory:");
  const org = store.createOrg("Partner"), base = { name: "P", category: "Polio", start: "2027-03-01", end: "2027-03-04", status: "planned", districts: ["D1"] };
  const { id } = store.addCampaign(org.id, { ...base, source: "Manual entry" });
  store.saveCampaign(store.systemOrg("HCM").id, { ...base, reference: "CMP-9", source: "HCM" });
  store.overlaps(7);
  store.joinHcm(id, "CMP-9", "Cell");
  assert.deepEqual(store.campaigns().map((x) => x.inHcm), ["CMP-9"]);
  assert.equal(store.all("SELECT * FROM overlaps").length, 0);
});
