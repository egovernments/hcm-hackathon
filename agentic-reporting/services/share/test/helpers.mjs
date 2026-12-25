import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../app.mjs";
import { makeLens } from "../lens.mjs";

/** A made-up data service: visits by ward, with the same yes/no answers the real one gives about filters. */
export function fakeData() {
  const wards = { Triavizu: ["Zemebodor|Belepim", 0.8, 100], Belozu: ["Zemebodor|Belepim", 0.75, 100], Pluarambo: ["Zemebodor|Kelodor", 0.72, 100], Tiny: ["Zemebodor|Kelodor", 0.9, 12], Far: ["Kelerizu|Pluaka", 0.9, 1000] };
  const M = [["tasks", "tasks", "number"], ["success_rate", "tasks", "percent"], ["refusal_rate", "tasks", "percent"], ["quantity", "resources", "number"], ["areas_flagged", "area_checks", "number"], ["duplicates", "tasks", "number"], ["records", "performance", "number"], ["died", "performance", "number"], ["refused", "performance", "number"], ["side_effects", "tasks", "number"]];
  const state = { wards, down: false, queries: [], asked: [] };
  const reply = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  const entity = (q) => q.entity ?? M.find((m) => m[0] === q.measure)?.[1];
  const ok = (q) => !(q.time && entity(q) === "area_checks") && (q.filters ?? []).every((f) => f.dimension !== "area" || entity(q) === "area_checks");
  /** Several questions at once, for the main figures: facilities with a target and a result, and the issue log. */
  // Dated questions about a place: one cycle's numbers, for the places the filters leave.
  const dated = (q) => {
    const at = { state: 0, lga: 1, ward: 2 }, F = Object.entries(state.sites ?? {}).filter(([, f]) => (q.filters ?? []).every((x) => !(x.dimension in at) || [x.value].flat().includes(f.at[at[x.dimension]]))), g = new Map();
    for (const [name, f] of F) { const k = q.kind === "value" ? "all" : q.dimension === "facility" ? name : f.at[at[q.dimension]], x = g.get(k) ?? { target: 0, treated: 0, records: 0 }; x.target += f.target ?? 100; x.treated += f.treated; x.records += f.records ?? 100; g.set(k, x); }
    return { rows: [...g].map(([group, v]) => ({ group, value: v[q.measure], values: v, count: 1 })) };
  };
  const many = ({ queries }) => {
    const F = Object.entries(state.sites ?? {}), of = (f, k) => ({ target: 100 * 3, treated: f.treated * 3, records: 300 })[k] ?? (/^target_cycle/.test(k) ? 100 : /^treated_cycle/.test(k) ? f.treated : 0), sum = (k) => F.reduce((a, [, f]) => a + of(f, k), 0), keys = (q) => [q.measure, ...(q.measures ?? [])];
    // What a partner's door offers: districts by state or by cycle, small sums left out.
    const partner = (q) => { const g = new Map(); for (const [, f] of F) for (const c of q.by === "cycle" ? [1, 2, 3] : [0]) { const k = `${f.at[1]}|${c}`, x = g.get(k) ?? { group: f.at[1], series: c ? `Cycle ${c}` : f.at[0], v: {} }; for (const m of keys(q)) x.v[m] = (x.v[m] ?? 0) + of(f, c ? `${m}_cycle_${c}` : m); g.set(k, x); }
      return { rows: [...g.values()].map(({ v, ...x }) => ({ ...x, value: v[q.measure], values: v, count: 1 })) }; };
    return { results: Object.fromEntries(Object.entries(queries).map(([name, q]) => [name, ["all", "kids"].includes(name) ? { ok: true, data: dated(q) } : q.dimension === "lga" ? { ok: true, data: partner(q) } : q.columns?.some((c) => c.startsWith("issue_finding") && !(state.notes ?? ["issue_finding"]).includes(c)) ? { ok: false, code: "UNKNOWN_DIMENSION", error: "no" } : { ok: true, data: q.entity === "issues" ? { records: state.issues ?? [] } : q.kind === "rows" ? { records: F.map(([facility, f]) => ({ state: f.at[0], lga: f.at[1], ward: f.at[2], facility })) } : q.kind === "series" ? { rows: [{ group: "2026-08-31T00:00:00Z", value: 1 }] }
      : { rows: (q.kind === "value" ? [["", null]] : F).map(([group, f]) => { const v = (k) => f ? of(f, k) : sum(k); return { group, value: v(q.measure), values: Object.fromEntries(keys(q).map((k) => [k, v(k)])) }; }) } }])) };
  };
  const fetch = async (u, init) => {
    if (state.down) throw new Error("connection refused");
    state.asked.push({ url: u, role: init?.headers?.["x-demo-role"], person: init?.headers?.["x-demo-person"], token: init?.headers?.authorization, body: init?.body });
    const one = init?.method === "POST" && JSON.parse(init.body).queries.run; // one part of a report; anything else is the main figures
    if (one) {
      const r = await fetchOne(one); if (r.status !== 200) return reply({ results: { run: { ok: false, error: "no" } } });
      const more = one.measures ?? [], num = (v) => v === "" || v === undefined ? null : Number(v), [, ...lines] = (await r.text()).trim().split("\n").map((l) => l.split(","));
      return reply({ results: { run: { ok: true, data: { rows: lines.map((l) => { const c = one.kind === "value" ? [null, ...l] : l, at = one.by ? 2 : 1; return { group: c[0], ...(one.by && { series: c[1] }), value: num(c[at]), values: Object.fromEntries(more.map((m, i) => [m, num(c[at + 1 + i])])), count: num(c.at(-1)) }; }) } } } });
    }
    const body = init?.method === "POST" ? JSON.parse(init.body) : null;
    // What has come in: state.arrived is { day: [facilities that reported] } for everybody, or a function of the filters.
    if (body && (body.queries.whole || body.queries.hours)) {
      const Q = body.queries, f = (Q.whole ?? Q.hours).filters, days = (typeof state.arrived === "function" ? state.arrived(f) : state.arrived) ?? { "2026-08-30": 9, "2026-08-31": 9 }, plan = (typeof state.planned === "function" ? state.planned(f) : state.planned) ?? Object.fromEntries(Object.keys(days).map((d) => [d, 100]));
      if (init.headers["x-demo-role"] === "partner") return reply({ results: Object.fromEntries(Object.keys(Q).map((k) => [k, k === "whole" ? { ok: true, data: { rows: [{ group: "records", value: 100, values: {} }] } } : { ok: false, code: "NO_TIME", error: "no" }])) });
      const rows = (o) => ({ ok: true, data: { rows: Object.entries(o).map(([group, value]) => ({ group, value, count: 1 })) } }), sum = (o) => Object.values(o).reduce((a, b) => a + b, 0) || null, on = (q) => ({ ok: true, data: { rows: Array.from({ length: days[q.time.from.slice(0, 10)] ?? 0 }, (_, i) => ({ group: `F${i}`, value: 5 })) } });
      return reply({ results: Object.fromEntries(Object.entries(Q).map(([k, q]) => [k, k === "whole" ? { ok: true, data: { rows: [{ group: "records", value: sum(days), values: { target: sum(plan) } }] } } : k === "came" ? rows(days) : k === "planned" ? rows(plan) : k === "hours" ? rows({ [`${q.time.from.slice(0, 10)}T09:00`]: 3, [`${q.time.from.slice(0, 10)}T18:00`]: 1 }) : on(q)])) });
    }
    if (body?.queries.r) return reply({ results: { r: state.silentFails ?? { ok: true, data: { rows: state.silent ?? [] } } } }); // places with a target, and their records
    if (body?.queries.state?.measure === "records" && body.queries.state.kind === "breakdown") { // every place, level by level
      const out = {}, seen = (rows) => ({ ok: true, data: { rows: [...new Map(rows.map((r) => [r.group, { ...r, value: 1, count: 1 }])).values()] } });
      for (const k of Object.keys(body.queries)) out[k] = k === "state" ? seen(Object.values(wards).map(([l]) => ({ group: l.split("|")[0] }))) : k === "lga" ? seen(Object.values(wards).map(([l]) => ({ group: l.split("|")[1], series: l.split("|")[0] }))) : k === "ward" ? seen(Object.entries(wards).map(([w, [l]]) => ({ group: w, series: l.split("|")[1] }))) : { ok: true, data: { rows: [] } };
      if (state.placesFail) out[state.placesFail] = { ok: false, kind: "timeout", error: "slow" };
      return reply({ results: out });
    }
    if (init?.method === "POST") return state.sites ? reply(many(JSON.parse(init.body))) : reply({ error: "no" }, 404);
    const url = new URL(u), q = url.searchParams.get("q") && JSON.parse(url.searchParams.get("q"));
    if (url.pathname.endsWith("/explain")) return reply({ ok: ok(q) });
    if (!q) return reply({ boards: [{ id: "b" }], catalogue: { measures: M.map(([key, e, format]) => ({ key, entity: e, format, label: key })), dimensions: [...["state", "lga", "ward", "facility", "community"].map((key) => ({ key })), ...(state.dimensions ?? [])] } });
    return reply({ error: "no" }, 404);
  };
  const fetchOne = async (q) => {
    if (!ok(q)) return reply({ error: "no" }, 400);
    state.queries.push(q);
    const inArea = ([w, [lga]]) => (q.filters ?? []).every((f) => {
      const [state, name] = lga.split("|"), have = { state, lga: name, ward: w }[f.dimension];
      if (have) return [f.value].flat().includes(have);
      return true;
    });
    const use = Object.entries(wards).filter(inArea), n = use.reduce((s, [, x]) => s + x[2], 0);
    const val = (list) => q.measure === "success_rate" ? list.reduce((s, [, x]) => s + x[1] * x[2], 0) / Math.max(1, list.reduce((s, [, x]) => s + x[2], 0)) : list.reduce((s, [, x]) => s + x[2], 0);
    if (["died", "refused"].includes(q.measure)) { const n = (lga) => state[q.measure]?.[lga] ?? 0, names = [...new Set(use.map(([, [lga]]) => lga))]; return reply(q.kind === "value" ? `v,Records\n${names.reduce((s, l) => s + n(l), 0)},50\n` : `LGA,v,Records\n${names.map((l) => `${l.split("|")[1]},${n(l)},25`).join("\n")}\n`); }
    if (q.kind === "value") return reply(`v,Records\n${val(use)},${n}\n`);
    if (q.kind === "series") return reply(`Day,v,Records\n2026-08-30,1,1\n${state.lastDay ?? "2026-08-31"},2,2\n`);
    if (q.measure === "records" || q.by) return reply(`x,up,v,Records\n${[...new Set(use.map(([w, [lga]]) => { const [s, l] = lga.split("|"); return { state: `${s}`, lga: `${l},${s}`, ward: `${w},${l}` }[q.dimension]; }))].filter(Boolean).map((r) => `${r},1,1`).join("\n")}\n`);
    return reply(`Ward,v,Records\n${use.map((e) => `${e[0]},${val([e])},${e[1][2]}`).join("\n")}\n`);
  };
  return { state, fetch };
}

export async function setup(over = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hack-share-")), cataloguePath = join(dir, "catalogue.json");
  const safe = over.safe ?? ["tasks", "success_rate"];
  writeFileSync(cataloguePath, JSON.stringify({ periods: [[1, "2026-07-02", "2026-07-06"], [2, "2026-07-30", "2026-08-03"], [3, "2026-08-27", "2026-08-31"]].map(([c, from, to]) => ({ campaign: "SMC 2026", cycle: `Cycle ${c}`, from, to })), entities: [{ key: "projects", fields: [{ key: "campaign", partnerSafe: true }, { key: "project_boundary", partnerSafe: true }, { key: "lga", partnerSafe: true }, { key: "product", partnerSafe: true }, { key: "distributor", partnerSafe: true }, { key: "ward", partnerSafe: true }, { key: "status" }] }], measures: ["tasks", "success_rate", "refusal_rate", "duplicates", "died", "refused", "side_effects"].map((key) => ({ key, label: key, ...(safe.includes(key) && { partnerSafe: true }) })), reports: [] }));
  const time = { at: new Date("2026-12-22T05:00:00Z") };
  const data = fakeData(), sent = [], calls = []; data.state.dimensions = over.dimensions;
  const mailer = over.mailer ?? { inbox: "http://inbox", testInbox: async () => true, fail: 0, async send(m) { if (this.fail > 0) { this.fail--; throw new Error("connection refused"); } sent.push(m); }, async find(id) { return sent.some((m) => m.messageId === id) ? "abc" : null; } };
  const render = over.render ?? (async (r) => { calls.push(r); return { bytes: Buffer.from("%PDF-1.4 test"), type: "application/pdf" }; });
  const app = await makeApp({ signIn: over.signIn ?? "header", verify: over.verify, people: over.people, dbPath: over.dbPath ?? join(dir, "t.db"), cataloguePath, clock: () => time.at, lens: over.lens ?? makeLens({ fetch: data.fetch, cataloguePath, keepAnswers: 0 }), mailer, render, words: over.words, log: over.log ?? (() => {}), retryFileAfter: 1, tickets: over.tickets ?? null, connected: over.connected ?? ["email", "sms", "whatsapp"], bridgeKey: over.bridgeKey, chatKey: over.chatKey, engineKey: over.engineKey, engineMost: over.engineMost, together: over.together, auditLog: over.auditLog, auditDemo: over.auditDemo, auditSql: over.auditSql });
  const stop = await app.start({ port: 0, host: "127.0.0.1", every: 1e9, seed: false });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (who, method, path, body, headers = {}) => {
    if (who?.token) { headers = { authorization: `Bearer ${who.token}`, ...headers }; who = who.as ?? null; }
    const [role, person] = Array.isArray(who) ? who : [who];
    const r = await fetch(base + path, { method, headers: { ...(role && { "x-demo-role": role }), ...(person && { "x-demo-person": person }), ...(body !== undefined && { "content-type": "application/json" }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const type = r.headers.get("content-type") ?? "";
    return { status: r.status, headers: r.headers, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const spec = (o = {}) => ({ title: "Daily", campaign: "SMC 2026", audience: "internal", sections: [{ title: "Visits", show: "kpi", query: { kind: "value", measure: "tasks" } }, { title: "Successful visits", show: "kpi", query: { kind: "value", measure: "success_rate" } }], ...o });
  const make = async (who, o) => (await call(who, "POST", "/reports", { spec: spec(o) })).body.report;
  const goto = async (iso) => { time.at = new Date(iso); await app.engine.tick(); };
  const fresh = () => app.engine.forget(); // answers are kept for a minute
  return { fresh, app, call, spec, make, sent, calls, mailer, data: data.state, time, goto, stop, dir };
}
