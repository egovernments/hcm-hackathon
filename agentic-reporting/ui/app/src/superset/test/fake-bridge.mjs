// A stand-in for the bridge on 127.0.0.1, for tests only. Answers have the bridge's shape; figures come from the reporting data
// service, plus one measure nobody here defines. The switch at /set changes the dashboard, as an analyst would.
import http from "node:http"; import fs from "node:fs";
const PORT = Number(process.env.PORT ?? 18521), LENS = process.env.LENS ?? process.env.DATA_URL ?? "http://127.0.0.1:8535", APP = process.env.APP ?? "http://127.0.0.1:18518";
const camp = [{ dimension: "campaign", op: "eq", value: "SMC 2026" }, { dimension: "state", op: "eq", value: "Zemebodor" }, { dimension: "lga", op: "eq", value: "Belepim" }];
export const Q = { total: { kind: "value", measure: "treated", filters: camp }, ward: { kind: "breakdown", dimension: "ward", measure: "treated", limit: 12, filters: camp } };
if (process.env.MEASURE) { Q.total.measure = Q.ward.measure = process.env.MEASURE; }
const asked = await (await fetch(`${LENS}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries: Q }) })).json();
for (const k of ["total", "ward"]) if (!asked.results[k].ok) throw new Error(JSON.stringify(asked.results[k]));
const T = asked.results.total.data.rows[0], W = asked.results.ward.data.rows;
const st = { v: 1, day: 10 }, drafts = new Map(); const at = () => `2026-12-22T${st.day}:00:00.000`;
const src = (n) => ({ system: "superset", ref: { chart: n, uuid: `u${n}`, dataset: 1 }, url: `http://127.0.0.1:${PORT}/explore/?slice_id=${n}` });
function model(more = {}) {
  const rate = st.v === 1 ? 0.4321 : 0.5678, M = Q.total.measure;
  return { modelVersion: "1.0", id: "superset:1", title: "Ward check", subtitle: "", campaign: "SMC 2026", audience: "internal", filters: [camp[0]], theme: "ministry", createdBy: "HCMDEMO.district", createdAt: "2026-12-22T10:00:00Z",
    datasets: [{ id: "visits_1", label: "Visits, by hand", source: { system: "superset" }, sql: "select secret_table" }], dimensions: [{ id: "visits_1__ward", label: "Ward" }, { id: "visits_1__day", label: "Date" }],
    measures: [{ id: "visits_1__double_marked", label: "Children marked twice", plain: "Share of children with two finger marks.", dataset: "visits_1", format: "percent", adds: "level", formula: { sql: "SUM(marked_twice) / COUNT(*)", dialect: "duckdb" }, certified: { by: "Data team (simulated)" } }, { id: "visits_1__visits", label: "Visits logged", dataset: "visits_1", format: "number", adds: "adds", formula: { sql: "COUNT(*)", dialect: "duckdb" } }],
    controls: [{ id: "a", label: "Campaign", type: "select", default: ["SMC 2026"], appliesTo: ["*"] }], layout: { columns: 12, tabs: [], items: [] },
    sections: [
      { id: "tab_1", title: "Overview", show: "text", query: null, text: "", kind: "text", fidelity: "exact", source: { system: "superset", ref: { component: "t" } } },
      { id: "c1", title: "Children treated", note: "", show: "kpi", kind: "number", query: Q.total, source: src(1), fidelity: "exact", data: { columns: [{ key: M, label: "x", kind: "measure" }], rows: [[T.value]] } },
      { id: "c2", title: st.v === 1 ? "Marked twice" : "Children marked twice", note: "", show: "kpi", kind: "number", query: { kind: "value", measure: "visits_1__double_marked" }, answerable: false, source: src(2), fidelity: "exact", data: { columns: [{ key: "visits_1__double_marked", label: "Children marked twice", kind: "measure", format: "percent" }], rows: [[rate]], asOf: "2026-12-22T10:00:00Z", from: "superset" } },
      { id: "c3", title: "Treated by ward", note: "", show: "bar", kind: "ranking", query: Q.ward, source: src(3), fidelity: "exact", data: { columns: [{ key: "ward", label: "Ward", kind: "dimension" }, { key: M, label: "x", kind: "measure" }], rows: W.map((r) => [r.group, r.value]) } },
      ...(st.v === 1 ? [{ id: "c4", title: "Visits logged by ward", note: "", show: "bar", kind: "ranking", query: { kind: "breakdown", dimension: "visits_1__ward", measure: "visits_1__visits" }, answerable: false, source: src(4), fidelity: "changed", why: "Chart type “pie” is shown as bars", data: { columns: [{ key: "visits_1__ward", label: "Ward", kind: "dimension" }, { key: "visits_1__visits", label: "Visits logged", kind: "measure", format: "number" }], rows: [["Triavizu", 1234], ["<img src=x onerror=alert(1)>", 567]], asOf: "2026-12-22T10:00:00Z", from: "superset" } }]
        : [{ id: "c6", title: "Visits logged each day", note: "", show: "line", kind: "trend", query: { kind: "series", measure: "visits_1__visits" }, answerable: false, source: src(6), fidelity: "exact", data: { columns: [{ key: "visits_1__day", label: "Date", kind: "time", grain: "day" }, { key: "visits_1__visits", label: "Visits logged", kind: "measure", format: "number" }], rows: [["2026-07-01", 400], ["2026-07-02", 610], ["2026-07-03", 580]], asOf: "2026-12-22T11:00:00Z", from: "superset" } }]),
      { id: "c5", title: "Live clock", show: "text", kind: "text", query: null, text: "This part is only in Superset: it is a plug-in.", fidelity: "not_carried", why: "it is a plug-in", source: src(5) },
      { id: "drafted_conclusion", title: "Conclusion", note: "Drafted by fixed rules.", show: "text", kind: "conclusion", query: null, text: "- The first conclusion.", fidelity: "exact" },
    ],
    provenance: { source: { system: "superset", ref: { dashboard: 1, uuid: "d1" }, url: `http://127.0.0.1:${PORT}/superset/dashboard/1/`, changedAt: at() }, readAt: "2026-12-22T10:00:00Z", readAs: "service", simulatedIdentity: true, synthetic: true, steps: [] },
    links: [{ rel: "original", system: "superset", href: `http://127.0.0.1:${PORT}/superset/dashboard/1/`, title: "Ward check" }], native: { superset: { state: { dataMask: { a: 1 }, activeTabs: [] } } },
    changes: { kept: [{ part: "Children treated", words: "Kept as a number, with its figures." }], changed: [{ part: "Visits logged by ward", words: "A pie is shown as bars." }], lost: [{ part: "Live clock", words: "Left out: it is a plug-in." }] }, ...more };
}
export const facts = { total: T.value };
const put = (id, person, updates) => { drafts.set(id, { person, m: model({ draft: { id, expiresAt: "2026-12-29T10:00:00Z", person: `HCMDEMO.${person}`, ...(updates ? { updates } : {}) } }) }); return id; };
put("a".repeat(40), "district"); put("b".repeat(40), "state");
// The bridge's own example, read from a real Superset dashboard.
const real = process.env.EXAMPLE && JSON.parse(fs.readFileSync(process.env.EXAMPLE, "utf8")); if (real) drafts.set("d".repeat(40), { person: real.draft.person.split(".")[1], m: real });
const wishes = new Map(), seen = [];
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"), say = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); }, no = (s, code) => say(s, { error: { code, message: code } });
  let raw = ""; for await (const c of req) raw += c; const body = raw ? JSON.parse(raw) : {}, p = u.pathname; let m;
  const who = /hack_bridge=(\w+)/.exec(req.headers.cookie ?? "")?.[1]; seen.push({ p, cookie: req.headers.cookie ?? "" });
  if (p === "/seen") return say(200, seen); if (p === "/set") { Object.assign(st, body); return say(200, st); } if (p === "/facts") return say(200, facts);
  if ((m = /^\/api\/drafts\/([a-f0-9]+)$/.exec(p))) { const d = drafts.get(m[1]); if (m[1] === "e".repeat(40)) return no(410, "expired"); if (!d) return no(404, "no_draft"); if (!who) return no(401, "sign_in"); return d.person === who ? say(200, d.m) : no(403, "not_yours"); }
  if (/^\/api\/dashboards\/\d+\/changed$/.test(p)) return say(200, { changed: at() > u.searchParams.get("since"), changedAt: at() });
  if (/^\/api\/dashboards\/\d+\/draft$/.test(p)) { if (!who) return no(401, "sign_in"); const id = Math.random().toString(16).slice(2); wishes.set(id, { ...body, who }); return say(200, { goTo: `http://127.0.0.1:${PORT}/report-bridge/update/${id}` }); }
  if ((m = /^\/report-bridge\/update\/(\w+)$/.exec(p))) { const w = wishes.get(m[1]), id = put([...crypto.getRandomValues(new Uint8Array(20))].map((x) => x.toString(16).padStart(2, "0")).join(""), w.who, w.for); res.writeHead(302, { location: `${APP}/#/reports?draft=${id}` }); return res.end(); }
  res.writeHead(200, { "content-type": "text/html" }); res.end("<h1>Stand-in dashboard</h1>");
}).listen(PORT, "127.0.0.1", () => console.log("fake bridge", PORT, facts.total));
