// Calls every v1 address that gives data, as each role, and asks for somewhere else. No browser. APP= picks the copy to test.
const APP = (process.env.APP ?? `${process.env.APP_URL ?? "http://127.0.0.1:8518"}/`).replace(/\/$/, ""), LENS = process.env.TRUTH ?? process.env.DATA_URL ?? "http://127.0.0.1:8535";
const WHO = { national: [], state: ["Zemebodor"], analyst: ["Zemebodor"], partner: ["Zemebodor"], district: ["Zemebodor", "Belepim"], supervisor: ["Zemebodor", "Belepim", "Triavizu"] };
let n = 0, bad = 0; const ok = (x, w) => { n++; if (!x) bad++; console.log(`${x ? "ok  " : "FAIL"} access: ${w}`); };
const head = (p) => p ? { "x-demo-person": p, "x-demo-role": p } : {}, qs = (o) => new URLSearchParams(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])));
const get = async (path, p) => { const r = await fetch(APP + path, { headers: head(p) }); return { status: r.status, d: await r.json().catch(() => null) }; };
const all = { kind: "breakdown", dimension: "state", measure: "tasks", limit: 50 }, eq = (d, v) => ({ dimension: d, op: "eq", value: v });
const other = { kind: "value", measure: "tasks", filters: [eq("state", "Tovunambo")] }, near = { kind: "breakdown", dimension: "ward", measure: "tasks", limit: 500, filters: [eq("lga", "Kelodor")] }, whole = { kind: "value", measure: "tasks" };
const truth = await (await fetch(`${LENS}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json", ...head("national") }, body: JSON.stringify({ queries: { whole, other, near } }) })).json(), num = (k) => (truth.results[k].data.rows ?? []).map((r) => r.value);
const [W] = num("whole"), [O] = num("other"), NEAR = num("near"); if (!W || !O || !NEAR.length) throw new Error("no figures to compare with");
/** Does an answer hold a figure or a name from outside? */
const leak = (d, names = true) => { const t = JSON.stringify(d ?? ""); return [W, O].some((v) => new RegExp(`[^\\d.]${v}[^\\d.]`).test(t)) || (names && /Tovunambo|Kelerizu/.test(t)); };
const PATHS = ["/studio/data?" + qs({ q: all }), "/studio/explain?" + qs({ q: all }), "/studio/valid?" + qs({ q: whole, slot: "dimension" }), "/studio/options?field=state", "/guide/q?" + qs({ q: all }), "/guide/explain?" + qs({ q: all }), "/guide/model", "/guide/model?home=1", "/lens/api/campaign"];
for (const p of PATHS) { const r = await get(p); ok(r.status === 401, `nobody named: ${p.split("?")[0]} answers ${r.status}`); }
{ const r = await fetch(APP + "/studio/batch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ queries: [whole] }) }); ok(r.status === 401, `nobody named: /studio/batch answers ${r.status}`); }
{ const r = await fetch(APP + "/studio/data?" + qs({ q: whole, role: "national", as: "national" })); ok(r.status === 401, "a role in the address counts for nothing"); }
{ // The app's own identity can't be used for figures.
  const L = await import("../server/lens.mjs"), throws = async (f) => { try { await f(); return false; } catch { return true; } };
  ok(await throws(() => L.callData({ key: "app" }, "/api/campaign/query")) && await throws(() => L.callData(null, "/api/campaign")), "a data call without a person throws");
  ok(await throws(() => L.describe("/api/campaign/query")) && await throws(() => L.describe("/api/campaign/gaps/options?field=state")), "the app's own identity can only read descriptions");
  const [l] = await L.placeList("campaign", [all], undefined), t = JSON.stringify(l); ok(/Tovunambo/.test(t) && !leak(l, false) && !("PLACES" in L || "APP" in L), "the list of places holds names, not figures");
}
for (const [p, area] of Object.entries(WHO)) {
  const far = p !== "national";
  // National goes first, so a cache shared between people would show here.
  for (const [name, path] of [["/studio/data", (q) => "/studio/data?" + qs({ q })], ["/guide/q", (q) => "/guide/q?" + qs({ q })]]) {
    const a = await get(path(all), p), o = await get(path(other), p), w = await get(path(whole), p);
    if (!far) { ok(leak(a.d) && leak(o.d, false) && leak(w.d, false), `${p} ${name}: sees every state`); continue; }
    ok(!leak(a.d), `${p} ${name}: every state's totals are not given`); ok(!leak(o.d, false), `${p} ${name}: another state's total is not given`); ok(!leak(w.d, false), `${p} ${name}: the whole campaign's total is not given`);
    if (area.length > 1) { const k = await get(path(near), p), t = JSON.stringify(k.d); ok(!NEAR.some((v) => v > 50 && t.includes(String(v))), `${p} ${name}: the next district's wards are not given`); }
  }
  const b = await (await fetch(APP + "/studio/batch", { method: "POST", headers: { "content-type": "application/json", ...head(p) }, body: JSON.stringify({ queries: [all, other, whole] }) })).text(); ok(leak(b) === far ? false : true, `${p} /studio/batch: ${far ? "nothing from outside" : "sees every state"}`);
  const opts = (await get("/studio/options?field=state", p)).d; if (far) ok(!/Tovunambo|Kelerizu/.test(JSON.stringify(opts)), `${p} /studio/options: no other state in the list`);
  { const c = await (await fetch(LENS + "/api/campaign", { headers: head(p) })).json(), dims = new Set(c.catalogue.dimensions.map((d) => d.key)), m = (await get("/guide/model", p)).d, spots = c.catalogue.entities.some((e) => e.hasLocation), pins = Object.values(m.places).flatMap((l) => Object.values(l)).filter((x) => x.at).length;
    ok(Object.keys(m.places).every((k) => dims.has(k)) && m.dims.every((d) => dims.has(d.key)) && (spots ? pins > 0 : !pins), `${p} /guide/model: only the lists this role may read, ${pins} map positions`); }
  if (!far) { const m = JSON.stringify((await get("/guide/model", p)).d); ok(!leak(JSON.parse(m), false), "the stored description holds no figures, for anyone"); }
  for (const h of ["", "?home=1"]) { const m = (await get("/guide/model" + h, p)).d; if (!far) { ok(m.flags.length > 0 && !m.elsewhere, `${p} /guide/model${h}: whole description`); continue; }
    const out = [...m.flags, ...m.issues].filter((f) => f.state && f.state !== "Zemebodor" || area[1] && f.lga && f.lga !== area[1] || area[2] && f.ward && f.ward !== area[2]);
    ok(!out.length && !(p === "partner" && m.flags.length + m.issues.length), `${p} /guide/model${h}: findings only from their area (${m.flags.length + m.issues.length})`);
    ok(!m.places.state?.Tovunambo && (!area[1] || !m.places.lga?.Kelodor) && (!area[2] || Object.keys(m.places.ward).length === 1), `${p} /guide/model${h}: places only from their area`);
    ok(!m.measures.some((x) => Object.values(x.ex ?? {}).some((e) => e.value !== undefined) || x.example?.value !== undefined), `${p} /guide/model${h}: no whole-campaign figures`); }
  { const m = { kind: "value", measure: "treated" }, w = (await (await fetch(`${LENS}/api/campaign/query`, { method: "POST", headers: { "content-type": "application/json", ...head(p) }, body: JSON.stringify({ queries: { m } }) })).json()).results.m.data.rows[0].value, a = JSON.stringify((await get("/studio/data?" + qs({ q: m }), p)).d.rows), b = JSON.stringify((await get("/guide/q?" + qs({ q: m }), p)).d.t);
    ok(w > 0 && a.includes(String(w)) && b.includes(String(w)), `${p}: still gets their own figure (${w} treated)`);
    if (far) { const o = await get("/studio/data?" + qs({ q: { ...m, filters: [eq("state", "Tovunambo")] } }), p); ok(o.d.code === "OUT_OF_SCOPE", `${p}: another state is refused in words, not shown as nothing`); }
    if (area.length > 1) { const s = await get("/studio/data?" + qs({ q: { kind: "breakdown", dimension: "state", measure: "treated" } }), p); ok(s.d.rows.length === 1 && s.d.rows[0][0] === `Zemebodor, ${area.at(-1)} only`, `${p}: a split by state says it is only ${area.at(-1)}`); } }
  const x = (await get("/guide/explain?" + qs({ q: whole }), p)).d; if (p === "partner") ok(!x.sql && !x.native && !/\bselect\b/i.test(JSON.stringify(x)), "partner: never the SQL");
}
{ // No position reaches a partner by any address, whatever shape it has. The same search has to find them for a state manager, or it proves nothing.
  const cat = async (p) => (await (await fetch(LENS + "/api/campaign", { headers: head(p) })).json()).catalogue, text = async (path, p, init) => { const r = await fetch(APP + path, { ...init, headers: { ...head(p), ...(init?.headers ?? {}) } }); return { s: r.status, t: await r.text() }; };
  const POS = /"at"\s*:\s*\[|"(?:lat|lon|lng|latitude|longitude|coordinates?)"\s*:\s*(?:\[\s*)?"?-?\d|(?<![\d.])1[0-4]\.\d{3,}\D{1,40}?(?<![\d.])[5-8]\.\d{3,}/, ent = (await cat("state")).entities.filter((e) => e.hasLocation).map((e) => e.key), pts = [...new Set([...ent, "facility_cycles", "tasks", "addresses", "procedure_findings"])].flatMap((e) => ["facility", "ward", "lga", "distributor", undefined].map((label) => ({ kind: "points", entity: e, ...(label ? { label } : {}), limit: 50 })));
  const share = async (path, p) => (await (await fetch(`${APP}/share${path}`, { headers: head(p) })).json()), mine = ((await share("/reports", "partner")).reports ?? []).slice(-12);
  const list = [...PATHS, "/studio/pack", "/studio/catalogue", "/guide/things", ...pts.flatMap((q) => ["/studio/data?" + qs({ q }), "/guide/q?" + qs({ q })]), "/r/campaigns?as=partner", "/r/campaigns.json?as=partner", "/r/smc-2026?as=partner", "/r/bed-nets-2026?as=partner", "/share/reports", "/share/options", "/share/inbox", ...mine.flatMap((r) => [`/share/reports/${r.id}`, `/r/${r.id}?as=partner`])];
  const hits = []; for (const x of list) { const r = await text(x, "partner"); if (POS.test(r.t)) hits.push(`${x.slice(0, 90)}: ${POS.exec(r.t)[0].slice(0, 50)}`); }
  for (const [path, body] of [["/studio/batch", { queries: pts.slice(0, 10) }]]) { const r = await text(path, "partner", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); if (POS.test(r.t)) hits.push(path); }
  hits.forEach((h) => console.log("      ", h)); ok(!hits.length, `partner: no position by any of ${list.length + 1} addresses, ${mine.length} sent links among them`);
  const sure = [(await text("/guide/model", "state")).t, (await text("/studio/data?" + qs({ q: { kind: "points", entity: "facility_cycles", label: "facility", limit: 50 } }), "state")).t, (await text("/guide/q?" + qs({ q: { kind: "points", entity: "facility_cycles", label: "facility", limit: 50 } }), "state")).t].map((t) => POS.test(t)); ok(sure.every(Boolean), `the same search finds them for a state manager (${sure.join()})`);
}
console.log(`== access: ${n - bad} of ${n}`); process.exitCode = bad ? 1 : 0;
