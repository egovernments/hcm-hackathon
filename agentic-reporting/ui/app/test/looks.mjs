// Every way between the five ways of showing a part gives a working part: for each part of the ready-made reports, from each way to each other way.
//   APP=http://… node test/looks.mjs [district,state,…]      made-up data, reads only
import { createServer } from "vite";
const APP = process.env.APP ?? `${process.env.APP_URL ?? "http://127.0.0.1:8518"}/`, WAYS = ["kpi", "bar", "line", "table", "map"], NAME = { kpi: "Number", bar: "Ranking", line: "Trend", table: "Table", map: "Map" };
let role = "district", bad = 0; const real = globalThis.fetch, kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }; globalThis.sessionStorage = globalThis.localStorage;
globalThis.location = new URL(APP); globalThis.history = { replaceState() {} }; globalThis.addEventListener ??= () => {}; globalThis.document = undefined;
globalThis.fetch = (u, i = {}) => real(new URL(u, APP), i);
const vite = await createServer({ root: new URL("..", import.meta.url).pathname, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true, include: [] } });
const lib = await vite.ssrLoadModule("/src/lib.ts"), change = await vite.ssrLoadModule("/src/change.ts"), store = await vite.ssrLoadModule("/src/store.ts"), access = await vite.ssrLoadModule("/src/access.ts");
const some = async (l, n, f) => { const todo = [...l.entries()], out = []; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = todo.shift());) out[x[0]] = await f(x[1]); })); return out; };
for (role of (process.argv[2] ?? "district,national,state,supervisor").split(",")) {
  access.switchTo(role); const pack = await lib.loadPack(), cases = new Map(); let ways = 0, parts = 0, said = 0;
  for (const c of pack.campaigns) for (const r of store.reportsFor(pack, role, c.name).list) { const spec = store.fromReport(pack, r, c.name);
    await some(spec.sections.filter((s) => WAYS.includes(s.show) && ["value", "breakdown", "series", "points"].includes(s.query.kind)), 6, async (s) => {
      parts++; const can = await change.waysToShow(pack, s), go = async (from, k) => from.show === k ? from : change.convert(pack, from, k);
      for (const a of WAYS) { if (can[a]) continue; const one = await go(s, a); for (const b of WAYS) { if (a === b || can[b]) continue; const two = await go(one, b); ways++; if (!two.query.kind) { bad++; console.log("FAIL", role, r.title, s.title, a, b, "no question"); continue; }
        const k = JSON.stringify([c.name, two.query, two.mapMeasure]); if (!cases.has(k)) cases.set(k, { ...two, id: "x" + cases.size, title: "Part " + cases.size, filters: spec.filters, campaign: c.name, said: `${r.title} / ${s.title}: ${NAME[a]} to ${NAME[b]}`, });
        // A limit is on the part, or the part says it was taken off. After the map it is back.
        const same = (f) => (g) => JSON.stringify(g) === JSON.stringify(f), gone = [...(s.query.filters ?? []), ...(s.query.time ? [s.query.time] : [])].filter((f) => ![...(two.query.filters ?? []), two.query.time, ...(two.off?.filters ?? []), two.off?.time].some(same(f))); if (two.off) said++;
        if (gone.length || (b !== "map" && two.off)) { bad++; console.log("FAIL", role, r.title, s.title, a, b, "a limit disappeared", JSON.stringify(gone)); } } } }); }
  // The same two steps as the page: the sharing service's limits, then the answer.
  const all = [...cases.values()], packs = []; for (const c of pack.campaigns) { const l = all.filter((x) => x.campaign === c.name); for (let i = 0; i < l.length; i += 12) packs.push(l.slice(i, i + 12)); }
  const fails = []; let done = 0;
  await some(packs, 4, async (l) => { const d = await store.share(role, "/scope", "POST", { spec: { ...store.newSpec({ campaign: l[0].campaign, filters: l[0].filters }), title: "Test", sections: l.map(({ said, off, filters, campaign, ...s }) => ({ ...s, text: "", note: "" })) } }).catch((e) => ({ spec: { sections: [] }, notes: [e.message] }));
    await Promise.all(l.map(async (x) => { const got = d.spec.sections.find((s) => s.id === x.id); done++; if (!got) return fails.push([x.said, (d.notes ?? []).find((n) => String(n).startsWith(`"${x.title}"`)) ?? d.notes?.[0]]);
      const v = await lib.fetchData(got.query); if (!v.ok) fails.push([x.said, v.code + " " + v.error]); else if (x.mapMeasure) { const m = await lib.runSection(pack, lib.mergeFilters({ kind: "breakdown", dimension: got.query.color, measure: x.mapMeasure, limit: 500 }, got.query.filters ?? []), []); if (!m.result?.ok) fails.push([x.said, "colours: " + m.result?.error]); } })); });
  bad += fails.length; console.log(`${fails.length ? "FAIL" : "ok  "} ${role}: ${parts} parts, ${ways} ways, ${done} different questions, ${fails.length} without a chart; ${said} times a map says which limit it took off`);
  const by = new Map(); for (const [s, w] of fails) by.set(w?.replace(/Part \d+/, "Part"), [...(by.get(w?.replace(/Part \d+/, "Part")) ?? []), s]); for (const [w, l] of by) console.log(`       ${l.length} x ${w}\n         ${l.slice(0, 3).join("\n         ")}`);
}
await vite.close(); process.exit(bad ? 1 : 0);
