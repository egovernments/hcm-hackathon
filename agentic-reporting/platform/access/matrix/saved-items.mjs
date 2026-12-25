// Can a person open somebody else's saved item by its address? Share, writer, exports, bridge drafts. Real sign-ins.
// It lists what each owner has, then asks for each address as people who don't have it in their own list. It reads; the one report it makes, it deletes.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { token } from "./tokens.mjs";
const T = "HCMDEMO", S = process.env.SHARE_URL ?? "http://127.0.0.1:8515", W = process.env.WRITER_URL ?? "http://127.0.0.1:8527", X = process.env.EXPORT_URL ?? "http://127.0.0.1:8514";
const who = ["national", "state", "analyst", "district", "supervisor", "partner", "district-2", "partner-2"], toks = {};
let right = 0; const wrong = [], notes = [], counts = {};
const ok = (group, what, good, saw) => { counts[group] ??= [0, 0]; counts[group][good ? 0 : 1]++; good ? right++ : wrong.push(`${group}: ${what} -> ${saw}`); };
const go = async (u, as, { method = "GET", body, headers = {} } = {}) => {
  const r = await fetch(u, { method, redirect: "manual", headers: { ...(as ? { authorization: `Bearer ${toks[as] ?? as}` } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90_000) });
  const b = Buffer.from(await r.arrayBuffer()), t = b.toString("utf8"); let j; try { j = JSON.parse(t); } catch { /* a file */ } return { s: r.status, j, t, b, code: j?.error?.code ?? j?.error, type: r.headers.get("content-type") };
};
for (const p of who) try { toks[p] = await token(T, p); } catch (e) { notes.push(`no sign-in for ${p}: ${e.message.slice(0, 80)}`); }
const people = who.filter((p) => toks[p]), none = (r) => r.code === "NO_ROUTE", closed = (r) => [401, 403, 404].includes(r.s) && !none(r);

// A csv answer with several parts is a zip: what counts is what is inside.
const inside = (r) => { if (r.b.subarray(0, 2).toString() !== "PK") return r.t; const d = mkdtempSync(join(tmpdir(), "hcm-zip-")); try { writeFileSync(join(d, "a.zip"), r.b); return execFileSync("python3", ["-I", "-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nfor n in z.namelist(): print('##',n); print(z.read(n).decode('utf8','replace'))", join(d, "a.zip")], { encoding: "utf8" }); } finally { rmSync(d, { recursive: true, force: true }); } };
// Share: reports. First, whatever a run that was cut off left behind.
const sweep = async () => { for (const r of (await go(`${S}/reports`, "national")).j?.reports ?? []) if (r.title === "Access test, private") notes.push(`share: a test report deleted: ${(await go(`${S}/reports/${r.id}`, "national", { method: "DELETE" })).s}`); };
await sweep();
const lists = {}; for (const p of people) { const r = await go(`${S}/reports`, p); lists[p] = new Map((r.j?.reports ?? []).map((x) => [x.id, x])); notes.push(`share: ${p} lists ${lists[p].size} reports (${r.s})`); }
const SECRET = "7319046"; // a made-up figure, to recognise wherever it turns up
const spec0 = { title: "Access test, private", campaign: "SMC 2026", audience: "internal", filters: [], sections: [{ id: "a", title: "Districts", show: "table", query: { kind: "breakdown", dimension: "lga", measure: "treated" } }, { id: "b", title: "Whole campaign", show: "table", data: { columns: ["area", "treated"], rows: [["everywhere", Number(SECRET)]] } }] };
let mine; { const r = await go(`${S}/reports`, "national", { method: "POST", body: { spec: spec0 } }); mine = r.j?.report?.id; notes.push(`share: test report made: ${r.s} ${r.code ?? ""} ${r.s > 299 ? r.t.slice(0, 200) : ""}`); if (mine) lists.national.set(mine, r.j.report); }
const temps = {}; for (const p of people) temps[p] = new Set(((await go(`${S}/templates`, p)).j?.templates ?? []).map((x) => x.id)); notes.push(`share: templates listed: ${people.map((p) => `${p} ${temps[p].size}`).join(", ")}`);
for (const id of temps.national ?? []) for (const p of people.filter((x) => !temps[x].has(id))) for (const path of ["", "/versions/1"]) { const r = await go(`${S}/templates/${id}${path}`, p); ok("share, a template not in one's list", `${p} ${path || "/"} ${id}`, closed(r), `${r.s} ${r.t.slice(0, 80)}`); }
const every = new Map(people.flatMap((p) => [...lists[p]]));
for (const id of every.keys()) for (const p of people.filter((x) => !lists[x].has(id))) {
  for (const path of ["", "?version=latest", "?version=1", "?scoped=1", "/versions", "/versions/1"]) { const r = await go(`${S}/reports/${id}${path}`, p); ok("share, another's report", `${p} ${path || "/"} of ${id === mine ? "the private test report" : id}`, closed(r), `${r.s} ${r.t.slice(0, 80)}`); }
}
if (mine) {
  for (const p of people.filter((x) => x !== "national")) {
    for (const [m, path, body] of [["POST", "/export", { format: "csv" }], ["POST", "/copy", {}], ["PUT", "/access", { level: "shared", with: [{ role: "partner", right: "view" }] }], ["DELETE", ""]]) { const r = await go(`${S}/reports/${mine}${path}`, p, { method: m, body }); ok("share, acting on another's report", `${p} ${m}${path}`, closed(r), `${r.s} ${r.t.slice(0, 80)}`); }
    const q = await go(`${S}/preview`, p, { method: "POST", body: { reportId: mine, channel: "email" } }); ok("share, preview of another's report", p, closed(q), `${q.s} ${q.t.slice(0, 80)}`);
  }
  for (const h of [{ "x-demo-role": "national", "x-demo-person": "national" }]) for (const p of ["partner", "district"]) { const r = await go(`${S}/reports/${mine}`, p, { headers: h }); ok("share, own token with another's name in a header", p, closed(r), `${r.s}`); }
  const sch = await go(`${S}/schedules`, "national", { method: "POST", body: { reportId: mine, name: "Access test", when: { type: "monthly", monthDay: 28, time: "03:00" }, timezone: "Africa/Lagos", channel: "email", to: ["me"], format: "link" } }), sid = sch.j?.schedule?.id; notes.push(`share: test schedule: ${sch.s} ${sid ? "" : sch.t.slice(0, 260)}`);
  if (sid) { for (const p of people.filter((x) => x !== "national")) for (const [m, path, body] of [["GET", "/runs"], ["PATCH", "", { active: false }], ["POST", "/test", { to: "me" }], ["DELETE", ""]]) { const r = await go(`${S}/schedules/${sid}${path}`, p, { method: m, body }); ok("share, another's schedule", `${p} ${m}${path}`, closed(r), `${r.s} ${r.t.slice(0, 80)}`); } const x = await go(`${S}/schedules/${sid}`, "national", { method: "DELETE" }); notes.push(`share: test schedule deleted: ${x.s}`); }
  const open = await go(`${S}/reports/${mine}/access`, "national", { method: "PUT", body: { level: "shared", with: ["state", "district", "supervisor"].map((role) => ({ role, right: "view" })) } }); notes.push(`share: opened to staff: ${open.s} ${open.s > 299 ? open.t.slice(0, 200) : ""}`);
  if (open.s < 300) for (const p of ["state", "district", "supervisor"].filter((x) => toks[x])) { for (const path of ["", "?version=1", "?version=latest", "?scoped=1", "/versions/1"]) { const r = await go(`${S}/reports/${mine}${path}`, p); ok("share, whole-campaign figures in a report one may open", `${p} ${path || "/"}`, r.s < 300 && !r.t.includes(SECRET), `${r.s} ${r.t.includes(SECRET) ? "the figure is there" : r.t.slice(0, 80)}`); }
    const f = await go(`${S}/reports/${mine}/export`, p, { method: "POST", body: { format: "csv" } }); ok("share, whole-campaign figures in its file", `${p} csv`, !inside(f).includes(SECRET) && (f.s < 300 || closed(f)), `${f.s} ${f.t.slice(0, 90)}`); notes.push(`share: ${p} csv file: ${f.s} ${f.type} ${f.b.length} bytes ${f.code ?? ""}`); }
  const d = await go(`${S}/reports/${mine}`, "national", { method: "DELETE" }), gone = await go(`${S}/reports/${mine}`, "national"); notes.push(`share: test report deleted (${d.s}), then ${gone.s}`);
}
// Share: what the lists themselves hold
for (const kind of ["schedules", "shares"]) { const got = {}; for (const p of people) { const r = await go(`${S}/${kind}`, p); got[p] = Object.values(r.j ?? {}).find(Array.isArray) ?? []; notes.push(`share: ${p} /${kind}: ${r.s}, ${got[p].length}`); }
  for (const x of got.national) for (const p of ["partner", "district", "partner-2", "district-2"].filter((q) => got[q] && x.id && !got[q].some((y) => y.id === x.id))) for (const path of kind === "schedules" ? [`/schedules/${x.id}`, `/schedules/${x.id}/runs`] : [`/${kind}/${x.id}`]) { const r = await go(`${S}${path}`, p); ok(`share, another's ${kind}`, `${p} ${path}`, closed(r) || r.s === 405, `${r.s} ${r.t.slice(0, 80)}`); } }

// Bridge: drafts. The ids are only in the bridge's own folder, so they are read there; what is asked is whether knowing one helps.
const B = process.env.BRIDGE_URL ?? "http://127.0.0.1:8521", DR = join(import.meta.dirname, "../../bridge/state/drafts"), own = {};
for (const f of (existsSync(DR) ? readdirSync(DR) : []).filter((x) => x.endsWith(".json"))) try { const d = JSON.parse(readFileSync(join(DR, f), "utf8")); if (Date.parse(d.expiresAt) > Date.now()) (own[d.owner] ??= []).push(f.slice(0, -5)); } catch { /* being written */ }
for (const [o, ids] of Object.entries(own)) for (const id of ids.slice(-4)) {
  const u = o.split(".")[1]; if (toks[u]) { const r = await go(`${B}/api/drafts/${id}`, u); ok("bridge, one's own draft opens", `${u} ${id.slice(0, 8)}`, r.s === 200, `${r.s} ${r.t.slice(0, 90)}`); }
  for (const p of [...people.filter((x) => x !== u), null]) for (const [path, body] of [["", null], ["/file", { spec: {}, format: "pdf" }]]) { const r = await go(`${B}/api/drafts/${id}${path}`, p, body ? { method: "POST", body } : {}); ok("bridge, another's draft", `${p ?? "nobody"} ${path || "/"} of ${o}`, closed(r), `${r.s} ${r.t.slice(0, 90)}`); }
}

// Writer
const runs = {}; for (const p of people) { const r = await go(`${W}/api/runs`, p); runs[p] = new Map((r.j?.runs ?? []).map((x) => [x.id, x])); notes.push(`writer: ${p} lists ${runs[p].size} runs (${r.s})`); }
for (const id of new Set(people.flatMap((p) => [...runs[p].keys()]))) { for (const p of people.filter((x) => !runs[x].has(id))) for (const path of ["", "/pdf", "/word"]) { const r = await go(`${W}/api/runs/${id}${path}`, p); ok("writer, another's text", `${p} ${path || "/"} ${id}`, closed(r), `${r.s} ${r.t.slice(0, 80)}`); } const n = await go(`${W}/api/runs/${id}/pdf`); ok("writer, nobody signed in", id, closed(n), `${n.s}`); }

// Exports keep nothing, so the way in is to ask for more than one's own. Names of other districts must not be in the file.
const LGAS = ((await go(`${X}/render`, "national", { method: "POST", body: { spec: { ...spec0, sections: [spec0.sections[0]] }, format: "csv" } })).t); const names = [...new Set([...LGAS.matchAll(/^"?([A-Z][a-z]+)"?,/gm)].map((m) => m[1]))]; notes.push(`export: national's file names ${names.length} districts`);
const OWN = { district: ["Belepim"], partner: ["Belepim", "Kelodor", "Fenapim", "Triaraxa", "Bruenda", "Dovavimi"] };
const one = { ...spec0, sections: [spec0.sections[0]] }, other = names.find((n) => !OWN.partner.includes(n) && n !== "Belepim"), tries = [["whole report", one, {}], ["filter to another district", { ...one, filters: [{ dimension: "lga", op: "eq", value: other }] }, {}], ["another's name in a header", one, { "x-demo-role": "national", "x-demo-person": "national" }], ["role and area in the request", { ...one, role: "national", area: "*" }, {}]];
for (const p of ["district", "partner"]) for (const [n, spec, headers] of tries) for (const format of ["csv", "json", "xlsx"].slice(0, 1)) { const r = await go(`${X}/render`, p, { method: "POST", body: { spec, format }, headers }); if (n.startsWith("filter")) notes.push(`export: ${p} asking for ${other} got: ${r.t.slice(0, 200).replace(/\s+/g, " ")}`); notes.push(`export: ${p}, ${n}: ${r.s} ${r.type} ${r.b.length} bytes ${r.code ?? ""}`);
  { const seen = names.filter((x) => !OWN[p].includes(x) && new RegExp(`^"?${x}"?,`, "m").test(inside(r))); ok("exports, more than one's own area", `${p}, ${n}`, names.length > 3 && !seen.length, `${r.s}, others in the file: ${seen.slice(0, 5)}`); } }
for (const p of ["partner"]) { const r = await go(`${X}/render`, p, { method: "POST", body: { spec: { ...one, sections: [{ id: "a", title: "Refused", show: "table", query: { kind: "breakdown", dimension: "lga", measure: "side_effects" } }] }, format: "csv" } }); ok("exports, a measure partners may not see", p, !names.some((x) => new RegExp(`^"?${x}"?,\\d`, "m").test(inside(r))), `${r.s} ${inside(r).slice(0, 160)}`); notes.push(`export: partner, side effects by district: ${r.s} ${inside(r).slice(0, 700).replace(/\s+/g, " ")}`); }
for (const u of [`${X}/render`, `${S}/reports`, `${W}/api/runs`]) { const r = await go(u, "abc.def.ghi", u.endsWith("render") ? { method: "POST", body: { spec: spec0, format: "csv" } } : {}); ok("a made-up token", u, closed(r), `${r.s} ${r.t.slice(0, 80)}`); }

await sweep();
console.log(notes.join("\n")); console.log("\nright / wrong"); for (const [k, [a, b]] of Object.entries(counts)) console.log(`${k}: ${a} / ${b}`);
console.log(`\n${right} right, ${wrong.length} wrong`); for (const w of wrong.slice(0, 40)) console.log("  " + w.replace(/\s+/g, " ").slice(0, 230)); process.exitCode = wrong.length ? 1 : 0;
