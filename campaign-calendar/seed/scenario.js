// Builds a complete calendar for a presentation in a new database file: node seed/scenario.js <new file> --email name@example.org [--passwords-from old.db] [--passwords-to file]
// Merges, decisions, objections and results go through the calendar's own API, so the same rules check them. No email leaves: it goes to a list in memory.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createApp } from "../app.js";
import { config } from "../lib/config.js";
import { addDays, dayInZone } from "../lib/dates.js";
import { applyHcm, fetchHcm } from "../lib/hcm.js";
import { createNotifier } from "../lib/notify.js";
import { openStore } from "../lib/store.js";

const DAY = 86400000, read = (f) => JSON.parse(readFileSync(new URL(f, import.meta.url), "utf8"));
const option = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const file = process.argv[2], email = option("email") || process.env.SCENARIO_EMAIL;
if (!file || existsSync(file) || !/^[^@\s]+@[^@\s]+$/.test(email || "")) { console.error("Give a new file, and --email or SCENARIO_EMAIL. Every address is that one with +something."); process.exit(1); }
const mailOf = (word) => email.toLowerCase().replace("@", `+${word}@`);

const data = read("./scenario.json"), store = openStore(file), today = dayInZone(Date.now(), config.timeZone);
applyHcm(store, await fetchHcm(), { timeZone: config.timeZone, districtLevel: config.hcm.districtLevel, exclude: config.hcm.exclude });
const districts = store.districts(), code = (name) => { const d = districts.find((x) => x.name === name); if (!d) throw new Error(`HCM has no district ${name}`); return d.code; };
const places = read("./places.json");
districts.forEach((d) => { const point = places[d.state]?.[d.name]; if (point) store.placeDistrict(d.code, ...point); });

/* organisations and campaigns */
const orgs = new Map(), passwords = [], ids = new Map(), all = data.organisations.flatMap((o) => (o.campaigns || []).map((c) => ({ ...c, org: o.name })));
const confirmed = (address, topic) => store.run("INSERT INTO subscribers (id, email, district, token, confirmed) VALUES (?,?,?,?,1)", crypto.randomUUID(), address, topic, crypto.randomUUID());
for (const { name, role = "partner", mail } of data.organisations) {
  const org = store.createOrg(name, role);
  orgs.set(name, org); passwords.push([name, org.code]);
  confirmed(mailOf(mail), `org:${org.id}`);
  store.setEmail(org.id, mailOf(mail));
  if (role === "partner") store.setVerified(org.id, true);
}
const save = (c, dates, extra = {}) => store.saveCampaign(orgs.get(c.org).id, { reference: `${c.source.slice(0, 2).toUpperCase()}-${c.key}`, name: c.name, category: c.category, source: c.source, status: c.status, districts: c.districts.map(code), start: dates.start, end: dates.end, ...extra });
for (const c of all) {
  save(c, c);
  if (c.moved) save(c, c.moved, { moveReason: c.moved.reason });
  ids.set(c.key, store.one("SELECT id FROM campaigns WHERE org_id = ? AND name = ?", orgs.get(c.org).id, c.name).id);
  if (c.moved) store.run("UPDATE date_changes SET at = ? WHERE campaign_id = ?", Date.now() - c.moved.daysAgo * DAY, ids.get(c.key));
}
const idOf = (key) => (key.startsWith("hcm:") ? store.one("SELECT id FROM campaigns WHERE source = 'HCM' AND name = ?", key.slice(4))?.id : ids.get(key));

/* workers, followers */
const work = read("./workers.json").campaigns.map(({ startInDays, days, id, ...c }) => ({ ...c, start: addDays(today, startInDays), end: addDays(today, startInDays + days - 1) })), w = data.workers;
let n = 0;
store.addWorkers(districts.flatMap((d) => Array.from({ length: w.count[d.name] ?? w.others }, () => {
  const i = n++, done = [...new Set([i, i * 3 + 1, i * 5 + 4].map((x) => x % work.length))].slice(0, 1 + (i % 3));
  return { id: `worker-${i + 1}`, name: `${w.first[i % w.first.length]} ${w.last[(i * 7 + Math.floor(i / w.first.length)) % w.last.length]}`, district: d.code, email: mailOf(`worker${i + 1}`), work: done.map((x, k) => ({ ...work[x], role: w.roles[(i + k) % w.roles.length] })) };
})));
data.followers.forEach((f) => confirmed(mailOf(f.mail), code(f.district)));

/* what people did, through the API */
const letters = [], notifier = createNotifier({ store, mailer: { sendMail: async (m) => { letters.push(m); } }, from: "calendar@example.org", publicUrl: config.publicUrl, windowDays: config.windowDays, today: () => today });
const server = createApp({ store, notifier, config });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`, cookies = new Map();
const call = async (who, method, path, body) => {
  const res = await fetch(base + path, { method, headers: { cookie: cookies.get(who) || "", ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) }), json = await res.json();
  if (!res.ok) throw new Error(`${who}: ${method} ${path}: ${json.message}`);
  if (res.headers.get("set-cookie")) cookies.set(who, res.headers.get("set-cookie").split(";")[0]);
  return json;
};
for (const [name, password] of passwords) await call(name, "POST", "/api/login", { name, code: password });
const COORDINATOR = data.organisations.find((o) => o.role === "coordinator").name, ownerOf = (key) => all.find((c) => c.key === key)?.org || COORDINATOR;
for (const pair of data.merged) {
  await call(ownerOf(pair[0]), "POST", "/api/merge", { campaigns: pair.map(idOf) });
  const round = (await call(COORDINATOR, "GET", "/api/rounds")).rounds.find((r) => r.members.some((m) => m.campaign === idOf(pair[0])));
  if (round.status === "proposed") await call(ownerOf(pair[1]), "POST", `/api/rounds/${round.id}/answer`, { answer: "yes" });
}
for (const { pair, by, decision, note } of data.decisions) await call(by, "POST", "/api/overlaps/decision", { key: pair.map(idOf).sort().join("|"), decision, note });
for (const c of all.filter((x) => x.results)) await call(c.org, "POST", `/api/campaigns/${ids.get(c.key)}/results`, { ...c.results, rows: c.results.rows.map((r) => ({ ...r, district: code(r.district) })) });
for (const { missed, by } of data.covered) await call(ownerOf(by), "POST", `/api/gaps/${store.one("SELECT key FROM past_results WHERE missed = ?", missed).key}/cover`, { campaign: ids.get(by) });
for (const o of data.objections) {
  const s = store.one("SELECT id FROM subscribers WHERE email = ? AND district = ?", mailOf(o.mail), code(o.district));
  store.saveReply({ campaign: store.campaigns().find((c) => c.id === ids.get(o.campaign)), district: code(o.district), who: `sub:${s.id}`, reason: o.reason, note: o.note });
}
await notifier.run(); // what is already known counts as told, so that nobody gets a pile of old news
server.close(); server.closeAllConnections();

/* a history that did not all happen in one minute */
store.all("SELECT id, start, end, status FROM campaigns WHERE source <> 'HCM' ORDER BY start").forEach((c, i) => {
  const over = c.status === "completed";
  store.run("UPDATE campaigns SET created = ?, updated = ? WHERE id = ?", Math.min(Date.now() - (50 - i) * DAY, Date.parse(c.start) - 45 * DAY), over ? Math.min(Date.now() - DAY, Date.parse(c.end) + 5 * DAY) : Date.now() - (2 + (i % 8)) * DAY, c.id);
});
store.run("DELETE FROM sessions");
if (option("passwords-from")) {
  const old = openStore(option("passwords-from"));
  old.all("SELECT name, code FROM orgs WHERE role <> 'system'").forEach((o) => { if (store.run("UPDATE orgs SET code = ? WHERE name = ?", o.code, o.name).changes) passwords.splice(passwords.findIndex(([name]) => name === o.name), 1); });
  old.close();
}
if (passwords.length && option("passwords-to")) writeFileSync(option("passwords-to"), passwords.map((p) => `${p.join(": ")}\n`).join(""), { mode: 0o600 });
store.close();
console.log(`${file}: ${all.length} partner campaigns, ${n} workers, ${letters.length} emails kept back. New passwords for: ${passwords.map(([name]) => name).join(", ") || "nobody"}`);
