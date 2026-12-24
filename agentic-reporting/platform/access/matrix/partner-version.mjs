// A partner version, read by everybody: two versions of the sharing service side by side, on copies of the same records and with real trial sign-ins.
//   TRIAL_ID=…/identity node matrix/partner-version.mjs OLD NEW      addresses on 127.0.0.1:18xxx
// Saves, shares and sends nothing; every file made leaves a line in the copy's activity list. Prints counts, never a figure or a title.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [OLD, NEW] = process.argv.slice(2), ID = process.env.TRIAL_ID, local = /^http:\/\/127\.0\.0\.1:18\d{3}$/;
if (![OLD, NEW].every((x) => local.test(x ?? "")) || !ID) { console.error("Say two copies' addresses and TRIAL_ID."); process.exit(2); }
let right = 0, bad = 0; const open = new Set(), say = (ok, who, what, why = "") => { if (ok) right++; else { bad++; console.log(`WRONG  ${who}: ${what}${why ? ` (${why})` : ""}`); } };
const PEOPLE = ["national", "state", "district", "supervisor", "analyst", "partner", "partner-2", "admin"], at = Object.fromEntries(PEOPLE.map((u) => [u, execFileSync(ID, ["token", "HCMDEMO", u], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim()]));
const ask = async (to, u, path, body) => { for (let i = 0; ; i++) { const r = await fetch(to + path, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${at[u]}`, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) }), b = Buffer.from(await r.arrayBuffer()); if (![429, 503].includes(r.status) || i > 3) return { status: r.status, type: r.headers.get("content-type") ?? "", b, json: () => JSON.parse(b.toString()) }; await new Promise((f) => setTimeout(f, 2000)); } };
/** The same but for times and numbers of a request. */
const plain = (r) => r.b.toString("latin1").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/"(?:id|request|requestId)":"[^"]*"/g, ""), sum = (x) => createHash("sha256").update(x).digest("hex").slice(0, 12);

const dir = mkdtempSync(join(tmpdir(), "partner-version-")); let n = 0;
/** The words of a csv file; several parts come as a zip and are read one after the other. */
const csv = (r) => { if (r.status !== 200) return null; if (!/zip/.test(r.type)) return r.b.toString(); const f = join(dir, `${++n}.zip`); writeFileSync(f, r.b); return execFileSync("unzip", ["-p", f], { maxBuffer: 1e8 }).toString(); }, even = (r) => (csv(r) ?? r.b.toString()).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/\d{1,2} \w+ \d{4},? (?:at )?\d\d:\d\d/g, "<time>");
const found = new Map(); // partner versions there are: saved reports and templates, as somebody who may open them sees them
for (const u of PEOPLE) for (const kind of ["reports", "templates"]) for (const x of ((await ask(NEW, u, `/${kind}`)).json()[kind] ?? []).filter((x) => x.audience === "partner")) { const o = found.get(x.id) ?? { kind, by: [] }; o.by.push(u); found.set(x.id, o); }
const reports = [...found].filter(([, x]) => x.kind === "reports"); if (!reports.length) { console.error("There is no saved partner version to read."); process.exit(3); }

for (const [id, x] of reports) for (const u of PEOPLE) {
  // who opens it, and what they see, is the same as today
  const [a, b] = await Promise.all([OLD, NEW].map((to) => ask(to, u, `/reports/${id}`))); say(a.status === b.status && plain(a) === plain(b), u, "opens a saved partner version just as before", `${a.status} and ${b.status}`); if (b.status !== 200) { say(!x.by.includes(u), u, "opens what their list shows", `${b.status}`); continue; }
  for (const format of ["csv", "json", "pdf", "docx"]) { const [f, g] = await Promise.all([OLD, NEW].map((to) => ask(to, u, `/reports/${id}/export`, { format }))); say(f.status === g.status && f.type === g.type, u, `gets the ${format} file just as before`, `${f.status} and ${g.status}`); if (g.status === 200 && f.status === 200 && format === "csv") say(even(f) === even(g), u, "the csv file has the same content as before"); }
}
// The same partner version, not saved: what each role's page shows, and the figures in its file.
const spec = async (id) => { const u = found.get(id).by[0], r = (await ask(NEW, u, `/reports/${id}`)).json(); return (r.report ?? r).spec; };
for (const [id] of reports) {
  const s = await spec(id); if (!s?.sections) { open.add("a partner version without its description"); continue; }
  const files = {}; for (const u of PEOPLE) {
    const [a, b] = await Promise.all([OLD, NEW].map((to) => ask(to, u, "/scope", { spec: s }))); say(a.status === b.status && plain(a) === plain(b), u, "a partner version on the page is described just as before", `${a.status} and ${b.status}`);
    const [f, g] = await Promise.all([OLD, NEW].map((to) => ask(to, u, "/export", { spec: s, format: "csv" }))); say(f.status === g.status && even(f) === even(g), u, "a partner version as a file is just as before", `${f.status} ${sum(f.b)} and ${g.status} ${sum(g.b)}`); files[u] = g;
    if (g.status !== 200) console.log(`note  ${u} gets no file (answer ${g.status}), before: ${f.status}`);
  }
  // Those who may share with partners get the partners' figures: cells of the same place agree.
  const rows = (r) => csv(r)?.split(/\r?\n/).filter((l) => /\d/.test(l)) ?? null, theirs = rows(files.partner);
  for (const u of ["national", "state"]) { const own = rows(files[u]); if (!own || !theirs) { open.add(`${u}'s figures against the partner's`); continue; } const same = own.filter((l) => theirs.includes(l)).length; console.log(`note  ${u}: ${same} of ${own.length} lines with figures stand in the partner's file of ${theirs.length} lines`); }
}
// The activity list, asked for one account by name.
const find = async (to, u, who) => { const r = await ask(to, u, `/audit?person=${encodeURIComponent(who)}&limit=200`); return r.status === 200 ? r.json().entries ?? [] : null; };
for (const who of ["HCMDEMO.district", "HCMDEMO.national", "HCMDEMO.partner"]) { const l = await find(NEW, "national", who); say(l?.length && new Set(l.map((e) => e.person?.label)).size === 1, "national", "finds the activity of one account by its name", `${l?.length} entries`); say(!/HCM(?:DEMO|OTHER)\.\w/.test(JSON.stringify(l)), "national", "the answer holds no account name"); }
for (const who of ["HCMDEMO.nobody", "HCMOTHER.district", "HCMDEMO.", "%", "HCMDEMO.%", "HCMDEMO._istrict", "' OR 1=1 --", "HCMDEMO.district' --"]) { const l = await find(NEW, "national", who); say(!l?.length, "national", "gets nothing for a name that isn't one", `${l?.length} entries for ${who}`); }
for (const u of ["state", "district", "supervisor", "analyst", "partner", "admin"]) { const l = await find(NEW, u, "HCMDEMO.national"); const before = await ask(OLD, u, "/audit?limit=200"), all = before.status === 200 && before.json().sees === "everyone"; say(all || !l?.length, u, "gets nothing of national by account name, unless they see everybody's activity anyway", `${l?.length} entries`); if (all) console.log(`note  ${u} sees everybody's activity today already`); }
for (const x of open) console.log(`not tested  ${x}`); console.log(`\n${right} right, ${bad} wrong, ${open.size} not tested; ${reports.length} partner versions, ${PEOPLE.length} people`); process.exit(bad ? 1 : open.size ? 3 : 0);
