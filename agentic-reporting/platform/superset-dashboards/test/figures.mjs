// Opens each dashboard in a browser as each person, with several filter settings, takes every figure Superset sends to the page, and asks the data
// service (8535) the same as that person. Every figure must agree, and every place must be one of theirs. Run: node test/figures.mjs [people]
// How people sign in: see sign-in.mjs. One person at a time, unless AT_ONCE says more.
import { launch } from "../../../ui/app/test/browser.mjs"; import { DASHBOARDS, filterId } from "../dashboards.mjs"; import { uuid } from "../lib.mjs"; import { signedIn } from "./sign-in.mjs";
const url = (process.env.SUPERSET_URL ?? process.env.TRIAL_SUPERSET_URL ?? "http://127.0.0.1:8533").replace(/\/$/, ""), DATA = `${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/api/campaign/query`;
const ROLE = { national: "national", state: "state", "state-2": "state", district: "district", "district-2": "district", supervisor: "supervisor", partner: "partner", analyst: "analyst" };
const DASH = { national: "campaign-results", state: "my-area", district: "my-area", analyst: "my-area", supervisor: "my-ward", partner: "partner-summary" };
/** Superset reads filters from the address in this shorthand for JSON. */
const rison = (v) => Array.isArray(v) ? `!(${v.map(rison).join(",")})` : v && typeof v === "object" ? `(${Object.entries(v).map(([k, x]) => `${rison(k)}:${rison(x)}`).join(",")})` : typeof v === "string" ? (/^[A-Za-z_][\w-]*$/.test(v) ? v : `'${v.replace(/[!']/g, "!$&")}'`) : v === true ? "!t" : v === false ? "!f" : v === null || v === undefined ? "!n" : String(v);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = async (p, queries) => { for (let i = 0; ; i++) { const r = await fetch(DATA, { method: "POST", headers: { "content-type": "application/json", "x-demo-role": ROLE[p], "x-demo-person": p }, body: JSON.stringify({ now: "2026-09-01T00:00:00Z", queries }) }); if (r.ok) return (await r.json()).results; if (r.status !== 503 || i > 12) throw new Error(`8535 answered ${r.status}`); await r.body?.cancel(); await wait(5000); } };
const f = (dimension, value) => ({ dimension, op: "in", value: [value].flat() });
let ranked = 0, empty = 0, good = 0, bad = 0, compared = 0; const say = (ok, w) => { ok ? good++ : bad++; if (!ok) console.log("FAIL", w); };
const same = (a, b) => (a === null || a === undefined) === (b === null || b === undefined) && (a === null || a === undefined || Math.abs(Number(a) - Number(b)) <= 1e-9 * Math.max(1, Math.abs(Number(b))));
const b = await launch();
async function person(p) {
  const d = DASHBOARDS.find((x) => x.id === DASH[ROLE[p]]), area = { national: "state", state: "lga", analyst: "lga", district: "ward", supervisor: "community", partner: "lga" }[ROLE[p]], partner = ROLE[p] === "partner";
  const campaigns = Object.fromEntries((await Promise.all(["SMC 2026", "Bed nets 2026"].map(async (c) => [c, (await ask(p, { a: { kind: "breakdown", dimension: area, measure: "target", limit: 100, filters: [f("campaign", c)] } })).a]))).map(([c, a]) => [c, (a.data?.rows ?? []).map((r) => r.group).sort()]));
  const smc = campaigns["SMC 2026"].length > 0, C = smc ? "SMC 2026" : "Bed nets 2026", views = [{ Campaign: C }, ...(partner ? [] : [{ Campaign: C, Cycle: [smc ? "Cycle 1" : "Single round"], "Campaign day": ["Day 01", "Day 02", "Day 03"] }]), smc ? { Campaign: C, Cycle: ["Cycle 1", "Cycle 3"], area: campaigns[C].slice(0, 1) } : { Campaign: C, area: campaigns[C].slice(0, 2) }, ...(partner ? [] : [{ Campaign: C, ...(smc ? { Dates: ["2026-07-02", "2026-07-05"] } : { Dates: ["2026-08-23", "2026-08-26"] }) }]), ...(ROLE[p] === "national" ? [{ Campaign: "Bed nets 2026" }] : [])];
  const { x, g } = await signedIn(b, url, p, { width: 1440, height: 2600 });
  
  for (const v of views) {
    const mask = {}, filters = [f("campaign", v.Campaign)]; let time;
    for (const x of d.filters) {
      const id = filterId(d, x.name), val = x.column === area ? v.area : x.dates ? v.Dates : v[x.name];
      if (!val) continue;
      if (x.dates) { const s = val.join(" : "); time = { from: `${val[0]}T00:00:00Z`, to: `${val[1]}T00:00:00Z` }; mask[id] = { id, extraFormData: { time_range: s }, filterState: { value: s }, ownState: {} }; continue; }
      if (x.name !== "Campaign") filters.push(f(x.column, val)); mask[id] = { id, extraFormData: { filters: [{ col: x.column, op: "IN", val: [val].flat() }] }, filterState: { value: [val].flat(), label: [val].flat().join(", ") }, ownState: {} };
    }
    const got = new Map(), on = async (r) => { if (!r.url().includes("/api/v1/chart/data") || !r.ok()) return; const q = JSON.parse(r.request().postData() ?? "{}"), n = q.form_data?.slice_id; const a = (await r.json().catch(() => null))?.result?.[0]; if (n && a?.data && a.colnames) got.set(n, a.data); }; g.on("response", on);
    got.clear(); await g.goto(`${url}/superset/dashboard/hcmdemo-${d.id}/?native_filters=${encodeURIComponent(rison(mask))}`); const ids = Object.fromEntries((await g.evaluate(async (at) => (await (await fetch(at)).json()).result, `${new URL(url).pathname.replace(/\/$/, "")}/api/v1/dashboard/hcmdemo-${d.id}/charts`)).map((c) => [c.uuid ?? c.slice_name, c.id]));
    const idOf = (c) => ids[uuid("HCMDEMO", d.id, c.id)] ?? ids[c.name]; // Superset asks for a tab's charts when it is opened, so each one is opened as a reader would.
    for (const t of d.tabs ?? [null]) { const here = d.charts.filter((c) => !t || t.charts.includes(c.id)); if (t && t !== d.tabs[0]) await g.locator(".dashboard .ant-tabs-tab", { hasText: t.name }).click({ timeout: 60_000 }); for (let i = 0; i < 220 && !here.every((c) => got.has(idOf(c))); i++) await wait(500); } await g.waitForTimeout(800); g.off("response", on);
    // The same question to the data service, chart by chart.
    const Q = {}, base = (m, more = []) => ({ measure: m, filters: [...filters, ...more], ...(time ? { time } : {}) });
    for (const c of d.charts) { const ms = c.params.metrics ?? [c.params.metric], only = c.params.only ? [f(...c.params.only)] : []; for (const m of ms) { const key = `${c.id}|${m}`, q = base(m, only);
      if (c.viz === "big_number_total") Q[key] = { kind: "value", ...q };
      else if (c.params.x_axis === "date") Q[key] = { kind: "series", grain: "day", ...q };
      else { const dims = c.params.x_axis ? [c.params.x_axis] : c.params.groupby, main = ["community", "facility", "ward", "lga"].find((k) => dims.includes(k)) ?? dims[0], by = ["product", "cycle"].find((k) => dims.includes(k) && k !== main); Q[key] = { kind: "breakdown", dimension: main, ...(by ? { by } : {}), limit: 500, ...q }; }
      if (["target_achievement", "treated_in_coverage"].includes(m)) Q[`${key}|records`] = { ...Q[key], measure: "records" }; } }
    const A = await ask(p, Q); let here = 0; const label = `${p}, ${JSON.stringify(v)}`;
    for (const c of d.charts) {
      const rows = got.get(idOf(c)); if (!rows) { say(false, `${label}: "${c.name}" got no answer`); continue; }
      const ms = c.params.metrics ?? [c.params.metric];
      for (const m of ms) {
        const a = A[`${c.id}|${m}`]; if (!a?.ok) { say(false, `${label}: 8535 does not answer "${c.name}" ${m}: ${JSON.stringify(a?.error ?? a).slice(0, 160)}`); continue; }
        const key = Q[`${c.id}|${m}`], name = (r) => key.kind === "value" ? "" : [r.group ?? r.t ?? r.bucket ?? r.date, r.by ?? r.series].join("|"); // a single value is labelled with its measure
        // No records is not 0% (docs/data/DEFINITIONS.md): then coverage must be empty here, whatever 8535 says. Partners keep the plain answer.
        const sent = ["target_achievement", "treated_in_coverage"].includes(m) && !partner ? A[`${c.id}|${m}|records`] : null; if (sent && !sent.ok) { say(false, `${label}: 8535 does not answer how many records "${c.name}" has`); continue; }
        const with_ = sent && new Set(sent.data.rows.filter((r) => Number(r.value) > 0).map(name)), R = a.data.rows.map((r) => (with_ && r.value !== null && !with_.has(name(r)) ? (empty++, { ...r, value: null }) : r));
        if (key.kind === "value") { const w = R[0]?.value ?? null, s = rows[0]?.[m] ?? null; say(same(s, w), `${label}: ${c.name}: Superset ${s}, 8535 ${w}`); here++; continue; }
        const at = new Map(); for (const r of R) at.set([r.group ?? r.t ?? r.bucket ?? r.date, r.by ?? r.series].filter((z) => z !== undefined && z !== null).map(String).map((z) => z.slice(0, key.kind === "series" ? 10 : 200)).join("|"), r.value);
        const k = (r) => key.kind === "series" ? new Date(r.date).toISOString().slice(0, 10) : [r[key.dimension], key.by ? r[key.by] : null].filter((z) => z !== null && z !== undefined).join("|");
        for (const r of rows) { const w = at.has(k(r)) ? at.get(k(r)) : undefined; if (w === undefined && r[m] !== null) say(false, `${label}: ${c.name}: ${k(r)} is not in 8535's answer (it has ${[...at.keys()].slice(0, 3)})`); else say(same(r[m], w ?? null), `${label}: ${c.name}, ${k(r)}, ${m}: Superset ${r[m]}, 8535 ${w}`); here++; }
        const all = [...at.values()].filter((z) => z !== null), lim = c.params.row_limit ?? 1000; say(rows.length === Math.min(lim, Math.max(rows.length === 0 ? 0 : 1, at.size)) || (key.kind === "series" && rows.length === at.size), `${label}: ${c.name}: ${rows.length} rows, 8535 has ${at.size}`);
        const by = c.params.timeseries_limit_metric, [, down, first, then] = /^ROW\((-?)(\w+), (.+)\)$/.exec((by?.sqlExpression ?? "").replace("SUM(target)", "target")) ?? [undefined, c.params.order_desc ? "-" : "", by, ""], places = then ? then.split(", ") : [];
        if (by && c.params.query_mode && !ms.includes(first)) say(false, `${label}: ${c.name}: ordered by ${first}, which it does not show`);
        if (m === first && all.length && c.params.query_mode) { ranked++; const best = all.sort((y, z) => (down ? z - y : y - z)).slice(0, rows.length), mine = rows.map((r) => r[m]).filter((z) => z !== null); say(mine.every((z, i) => same(z, best[i])), `${label}: ${c.name}: not the ${down ? "highest" : "lowest"} ones, in order`);
          const name = (r) => places.map((x) => String(r[x])), low = (y, z) => { for (let i = 0; i < y.length; i++) if (y[i] !== z[i]) return y[i] < z[i]; return true; }; say(places.length > 0 && rows.every((r, i) => !i || r[m] !== rows[i - 1][m] || low(name(rows[i - 1]), name(r))), `${label}: ${c.name}: places with the same number are not from A to Z`); }
      }
    }
    compared += here; console.log(`${label}: ${here} figures compared`);
  }
  await x.close();
}
const people = (process.argv[2] ?? "national,state,district,partner,supervisor,analyst").split(","); await Promise.all(Array.from({ length: Number(process.env.AT_ONCE ?? 1) }, async () => { while (people.length) { const p = people.shift(); try { await person(p); } catch (e) { say(false, `${p}: ${e.message.slice(0, 200)}`); } } }));
await b.close(); console.log(`${compared} figures compared, ${good} checks right, ${bad} wrong, ${ranked} lists in order${empty ? `; ${empty} answers of 8535 were 0% for places without records, and had to be empty here` : ""}`); process.exit(bad ? 1 : 0);
