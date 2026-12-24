// The app's one small server: static files, plus proxies so the browser only ever talks to this origin.
//   /lens/*    -> data API (GET only; the app never edits boards)
//   /export/*  -> export service    /share/* -> roles, sharing, schedules
//   /studio/*  -> helpers that call the data API: parsed rows, and "which choices are valid here"
import { explained } from "./explained.mjs";
import { named } from "../src/names.mjs";
import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { lines, pack as pack1, packBig, serve, warm } from "./files.mjs";
import { lowActivityOf, lowNames, withRecords, withoutZeros } from "./missing.mjs";
import { rightly, some } from "./none.mjs";
import { closedAnswer, hasClosed } from "../src/closed.mjs";
import { door, passOn } from "./access.mjs";
import { noPeople, onward, ours } from "./ours.mjs";
import { atBase } from "./base.mjs";
import { dataLabel } from "./label.mjs";
import { NO_LAST_DAY, asOfFrom, catalogue, countsBack } from "./settings.mjs";
import { DATA, NoOne, asked, callData, describe, forPerson, outside, partOf, placeList, refused, whoAsks } from "./lens.mjs";
import { WHERE_A_HOME_IS, currentModel, findings, ownPlaces, ownValues, query as ask1, serviceStatus, startModel, things } from "./guide-model.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const dist = process.env.DIST ? path.resolve(process.env.DIST) : path.resolve(here, "../dist");
const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? 8518);
const up = {
  export: process.env.EXPORT ?? process.env.EXPORT_URL ?? "http://127.0.0.1:8514",
  share: process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515",
};
const PACK = "campaign";
const LABEL = dataLabel({ pack: process.env.PACK ?? PACK, url: DATA, catalogue: path.join(root, "app/catalogue/catalogue.json") });

const send = (res, code, body, type = "application/json") => {
  const { b, h } = pack1(res.req, typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...h });
  res.end(b);
};
const lens = (who, p) => callData(who, `/api/${PACK}${p}`);

// ---- pack description, one for each person's rights: partners have fewer numbers than others. Cached briefly
const metas = new Map();
async function getMeta(who) {
  let e = metas.get(who.key); if (!e) { metas.set(who.key, e = { at: 0 }); if (metas.size > 60) metas.delete(metas.keys().next().value); }
  if (e.meta && Date.now() - e.at < 30000) return e.meta;
  e.wait ??= (async () => {
    try {
      const r = await lens(who, "");
      if (!r.ok) throw new NoOne(r.status === 503 ? 503 : 403, r.status === 503 ? "BUSY" : "NOT_PERMITTED", refused(r.status, await r.json().catch(() => ({}))).error);
      const m = await r.json(); if (!m?.catalogue) throw new NoOne(503, "BUSY", refused(503, {}).error); // it is still reading its data
      const print = JSON.stringify([m.catalogue.measures, m.catalogue.dimensions, m.catalogue.entities]);
      if (e.meta && e.meta.print !== print) { cache.clear(); explains.clear(); finds.clear(); asOf = null; }
      for (const x of m.catalogue.measures) x.label = named(x.label);
      for (const x of m.catalogue.reports ?? []) for (const s of x.sections ?? []) if (s.title) s.title = named(s.title);
      m.catalogue.dimensions = m.catalogue.dimensions.filter((d) => !WHERE_A_HOME_IS.test(d.key));
      e.keys = { measures: new Set(m.catalogue.measures.map((x) => x.key)), dimensions: new Set(m.catalogue.dimensions.map((x) => x.key)) };
      e.meta = { ...m, print, keys: e.keys }; e.at = Date.now(); return e.meta;
    } finally { e.wait = null; }
  })();
  return e.wait;
}
/** Findings are read as the person, so the data service decides which are theirs. */
const finds = new Map(), bare = (l) => Object.fromEntries(Object.entries(l).map(([k, x]) => [k, Object.fromEntries(Object.entries(x).map(([v, { at, ...i }]) => [v, i]))])); // a position only ever comes from an answer to this person
async function getFindings(who, version) {
  const k = who.key + version; let f = finds.get(k);
  if (!f || Date.now() - f.at > 600000) { f = { at: Date.now(), p: (async () => { const c = (await getMeta(who)).catalogue, m = currentModel(), [found, places, values] = await Promise.all([findings(who, c), ownPlaces(who, c, m), ownValues(who, c, m)]); return { ...found, values, places: { ...bare(m.places), ...places } }; })() }; f.p.catch(() => finds.delete(k)); finds.set(k, f); if (finds.size > 60) finds.delete(finds.keys().next().value); }
  return f.p;
}

// ---- rows, by the data API's "several queries at once": whatever the page asks for within a few ms is one request
const waiting = []; let timer = null, inflight = 0;
function ask(who, q, now, urgent) {
  if (hasClosed(q?.filters)) return Promise.resolve(closedAnswer());
  return new Promise((ok, no) => { waiting[urgent ? "unshift" : "push"]({ who, q, now, ok, no }); timer ??= setTimeout(flush, 12); });
}
async function flush() {
  timer = null;
  while (waiting.length && inflight < 4) { inflight++; const { now, who } = waiting[0], jobs = []; for (let i = 0; i < waiting.length && jobs.length < 10;) waiting[i].now === now && waiting[i].who.key === who.key ? jobs.push(...waiting.splice(i, 1)) : i++; run(who, jobs, now); }
}
const withLow = (r, names) => r?.ok && names.length ? { ...r, data: { ...r.data, low: names } } : r;
async function run(who, jobs, now) {
  const sent = jobs.map((j) => withRecords(j.q)), low = jobs.map((j) => who.role === "partner" ? null : lowActivityOf(j.q));
  try {
    const r = await callData(who, `/api/${PACK}/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now: now ?? undefined, queries: Object.fromEntries([...sent.map((x, i) => ["q" + i, x.q]), ...low.map((q, i) => ["low" + i, q]).filter(([, q]) => q)]) }) });
    const d = await r.json().catch(() => ({}));
    jobs.forEach((j, i) => j.ok(d.results?.["q" + i] ? withLow(withoutZeros(j.q, sent[i].added, d.results["q" + i]), lowNames(d.results["low" + i])) : refused(r.status, d)));
  } catch (e) { jobs.forEach((j) => j.ok({ ok: false, kind: "unreachable", error: "The data service did not answer in time." })); }
  finally { inflight--; flush(); }
}
// A finding may end with the whole campaign's figure ("18% (699 of 3902); campaign: 8%"). Only national sees that, so it goes.
const noWider = (v) => typeof v === "string" ? v.replace(/;\s*campaign:\s*[\d.,]+\s*%/gi, "") : v;
/** Why a figure is empty, by place and measure, so that a cell can say "No records" or "No target". */
const blanks = (q, rows, name) => { if (q.by || !["value", "breakdown"].includes(q.kind)) return {}; const l = (rows ?? []).filter((r) => r.blank).map((r) => [String(q.kind === "value" ? "" : name(r.group ?? null)), r.blank]); return l.length ? { blank: Object.fromEntries(l) } : {}; };
// One flat table with a key on every column, whatever kind of question it was.
function shape(q, d, meta, who) {
  const lab = (k, l) => l.find((x) => x.key === k)?.label ?? k, dim = (k) => ({ key: k, role: "dim", label: lab(k, meta.catalogue.dimensions) }), mea = (k) => ({ key: k, role: "measure", label: lab(k, meta.catalogue.measures) });
  if (q.kind === "rows" || q.kind === "points") {
    const keys = q.kind === "rows" ? q.columns : d.columns ?? [];
    return { columns: keys.map((k) => k === "lat" || k === "lon" ? { key: k, role: "geo", label: k } : dim(k)), rows: (d.records ?? []).map((r) => keys.map((k) => noWider(r[k] ?? null))) };
  }
  const more = (q.measures ?? []).filter((k) => k !== q.measure), lead = q.kind === "breakdown" ? [dim(q.dimension)] : q.kind === "series" ? [{ key: "time", role: "time", label: "Date" }] : [];
  const columns = [...lead, ...(q.by ? [dim(q.by)] : []), mea(q.measure), ...more.map(mea), ...(q.compare ? [{ key: "previous", role: "previous", label: "Previous period" }, { key: "change", role: "change", label: "Change" }] : []), ...(q.share ? [{ key: "share", role: "share", label: "Share" }] : []), { key: "n", role: "count", label: "Records" }];
  const name = partOf(who, q.dimension, q), name2 = partOf(who, q.by, q);
  const rows = (d.rows ?? []).map((r) => { const c = r.compare ?? (q.kind === "value" ? d.compare : null); return [...(lead.length ? [lead[0].role === "dim" ? name(r.group ?? null) : r.group ?? null] : []), ...(q.by ? [name2(r.series ?? null)] : []), r.value ?? null, ...more.map((k) => r.values?.[k] ?? null), ...(q.compare ? [c?.previous ?? null, c?.delta ?? null] : []), ...(q.share ? [r.share ?? null] : []), r.count ?? null]; });
  return { columns, rows };
}

// ---- "today" for the data: the day after the last visit recorded, so "last 7 days" means the last 7 days of data
let asOf = null, asOfWait = null, unknown = { at: 0, v: null };
async function getAsOf() {
  if (asOf) return asOf; if (Date.now() - unknown.at < 3000) return unknown.v; // one page asks dozens of times
  asOfWait ??= (async () => {
    try {
      const m = (await (await describe(`/api/${PACK}`)).json());
      const timed = new Set(m.catalogue.entities.filter((e) => e.hasTime).map((e) => e.key));
      const pick = ["tasks", "households"].filter((k) => m.catalogue.measures.some((x) => x.key === k && timed.has(x.entity)));
      const key = pick[0] ?? m.catalogue.measures.find((x) => timed.has(x.entity) && x.nature === "adds")?.key;
      let day = null;
      if (key) {
        const [r] = await placeList(PACK, [{ kind: "series", measure: key, grain: "day" }], new Date(Date.now() + 864e5 * 366).toISOString());
        if (r) day = r.rows.filter((x) => x[1] > 0).map((x) => x[0]).filter((d) => /^\d{4}-\d\d-\d\d/.test(d)).sort().at(-1)?.slice(0, 10) ?? null;
      }
      const it = asOfFrom(day, key); if (day) asOf = it; else unknown = { at: Date.now(), v: it }; return it; // not known: asked again after three seconds
    } finally { asOfWait = null; }
  })();
  return asOfWait;
}

// No place to group by: put positions in squares. The finest squares that still hold nearly all positions in
// groups of five or more, with at most a few hundred pins. Smaller groups are left out and counted.
function bySquare(q, v, least) {
  const at = v.rows.filter(([a, o]) => typeof a === "number" && typeof o === "number"), t = q.color ? v.columns.findIndex((c) => c.key === q.color) : -1, sizes = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5];
  for (const cell of sizes) {
    const cells = new Map();
    for (const r of at) { const y = Math.floor(r[0] / cell), x = Math.floor(r[1] / cell), k = y + "," + x, c = cells.get(k) ?? { la: (y + .5) * cell, lo: (x + .5) * cell, n: 0, tags: new Set() }; c.n++; if (t >= 0) c.tags.add(r[t]); cells.set(k, c); }
    const all = [...cells.values()], pins = all.filter((c) => c.n >= least).sort((a, b) => b.n - a.n), hidden = all.reduce((s, c) => s + (c.n < least ? c.n : 0), 0);
    if ((hidden <= at.length * .1 && pins.length <= 400) || cell === sizes.at(-1))
      return { ...v, cell, hidden, columns: [{ key: "square", role: "dim", label: "Square" }, { key: "lat", role: "geo", label: "Latitude" }, { key: "lon", role: "geo", label: "Longitude" }, { key: "n", role: "count", label: "Positions recorded" }, ...(t >= 0 ? [{ key: q.color, role: "dim", label: v.columns[t].label }] : [])],
        rows: pins.map((c, i) => [`Square ${i + 1}`, +c.la.toFixed(3), +c.lo.toFixed(3), c.n, ...(t >= 0 ? [c.tags.size === 1 ? [...c.tags][0] : null] : [])]) };
  }
}
// A point is somebody's home. The browser only ever gets one averaged pin per place, never the homes themselves.
function byPlace(q, v, meta) {
  const place = q.label ?? q.color, LEAST = 5, okPlace = /facility|ward|lga|district|county|state|city|communit|locality|area|place/i;
  if (!place || !okPlace.test(place)) return bySquare(q, v, LEAST);
  const at = (k) => v.columns.findIndex((c) => c.key === k);
  const g = at(place), t = q.label ? at(q.color) : -1, m = new Map();
  if (g < 0) return { ok: false, code: "NOT_SUPPORTED", error: `No ${place} came back with the map positions.` };
  for (const r of v.rows) {
    const k = r[g] ?? "(none)", [la, lo] = r; if (typeof la !== "number" || typeof lo !== "number") continue;
    const a = m.get(k) ?? { la: 0, lo: 0, n: 0, tags: new Set() }; a.la += la; a.lo += lo; a.n++; if (t >= 0) a.tags.add(r[t]); m.set(k, a);
  }
  const label = (k) => meta.catalogue.dimensions.find((d) => d.key === k)?.label ?? k;
  // A facility is a public place; everywhere else fewer than five positions could point at one home, so that place gets no pin.
  let hidden = 0; if (!/^facilit/.test(q.entity ?? "")) for (const [k, a] of m) if (a.n < LEAST) { hidden += a.n; m.delete(k); }
  // A place that had different statuses at different times gets none: the reader is told to pick one cycle.
  return { ...v, hidden, columns: [{ key: place, role: "dim", label: label(place) }, { key: "lat", role: "geo", label: "Latitude" }, { key: "lon", role: "geo", label: "Longitude" }, { key: "n", role: "count", label: "Positions recorded" }, ...(t >= 0 ? [{ key: q.color, role: "dim", label: label(q.color) }] : [])],
    rows: [...m].map(([k, a]) => [k, +(a.la / a.n).toFixed(3), +(a.lo / a.n).toFixed(3), a.n, ...(t >= 0 ? [a.tags.size === 1 ? [...a.tags][0] : null] : [])]).sort((x, y) => y[3] - x[3]) };
}

const cache = new Map(), pending = new Map(), explains = new Map();
const TTL = 5 * 60e3;
/** Does a question touch a column that says where a home is? */
const asksHome = (q) => { let hit = false; JSON.stringify(q, (_k, v) => { if (typeof v === "string" && WHERE_A_HOME_IS.test(v)) hit = true; return v; }); return hit; };
const NO_HOMES = { ok: false, code: "PRIVATE", error: "Exact positions of homes are not shown." };
async function getData(who, q, urgent) {
  if (asksHome(q)) return NO_HOMES;
  const meta = await getMeta(who);
  if (outside(who, q, currentModel()?.places)) return OUTSIDE;
  const { now } = await getAsOf(); if (!now && countsBack(q)) return NO_LAST_DAY;
  const k = who.key + now + JSON.stringify(q);
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  if (pending.has(k)) return pending.get(k);
  const p = (async () => {
    // Pins are averaged per place here, so all of a place's positions are needed, not the first few.
    const r = await ask(who, q.kind === "points" ? { ...q, limit: undefined } : q, now, urgent);
    if (!r.ok) return { ok: false, code: r.kind === "refused" ? await meant(r) : "BUSY", error: r.error, nearest: r.nearest, key: r.key };
    const v = { ok: true, readAt: new Date().toISOString(), now, describes: r.describes, notes: r.data.notes, truncated: !!r.data.truncated, ...shape(q, r.data, meta, who), ...(r.data.silent ? { silent: r.data.silent.map(partOf(who, q.dimension, q)) } : {}), ...(r.data.low ? { low: r.data.low.map(partOf(who, q.dimension, q)) } : {}), ...blanks(q, r.data.rows, partOf(who, q.dimension, q)) };
    const good = who.role !== "partner" && !r.data.rows?.length && rightly(q, (meta.catalogue.dimensions.find((d) => d.key === q.dimension)?.label ?? "place").toLowerCase()); if (good) { const a = await ask(who, good.ask, now, urgent); if (a.ok && some(a.data.rows)) v.none = good.say; }
    return q.kind === "points" ? byPlace(q, v, meta) : v;
  })().then((v) => { if (v.code !== "BUSY") { cache.set(k, { v, at: Date.now() }); if (cache.size > 3000) cache.delete(cache.keys().next().value); } return v; })
    .finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}
const OUTSIDE = { ok: false, code: "OUT_OF_SCOPE", error: "This place is outside the area this person may see." };
/** "No such number" may only mean "not for this person". Partners read a smaller list. */
let allKeys = null; const everyKey = () => (allKeys ??= describe(`/api/${PACK}`).then((r) => r.json()).then(({ catalogue: c }) => new Set([...c.measures, ...c.dimensions, ...c.entities].map((x) => x.key))).finally(() => setTimeout(() => { allKeys = null; }, 60000).unref()));
const meant = async (r) => /^UNKNOWN_/.test(r.code ?? "") && r.key && await everyKey().then((k) => k.has(r.key), () => false) ? "NOT_PERMITTED" : r.code ?? "REFUSED";
async function explain(who, q) {
  const k = who.key + JSON.stringify(q);
  if (explains.has(k)) return explains.get(k);
  const r = await lens(who, `/explain?${new URLSearchParams({ q: JSON.stringify(q) })}`);
  let v; try { v = await r.json(); } catch { v = { ok: false, error: `answered ${r.status}` }; }
  if (v.ok === undefined || r.status === 503) v = refused(r.status, v); if (!v.ok && v.code) v = { ...v, code: await meant(v) };
  if (r.ok) { explains.set(k, v); if (explains.size > 8000) explains.delete(explains.keys().next().value); }
  return v;
}
// Which measures or dimensions can go in this slot? Ask the data API about each one instead of guessing.
async function valid(who, q, slot) {
  const m = await getMeta(who), c = m.catalogue;
  const pool = slot === "measure" || slot === "measures" ? c.measures : c.dimensions.filter((d) => d.type !== "time");
  const out = {};
  await Promise.all(pool.map(async ({ key }) => {
    let t = { ...q };
    if (slot === "measures") t.measures = [...(q.measures ?? []).filter((x) => x !== key), key];
    else if (slot === "filter") t.filters = [...(q.filters ?? []).filter((f) => f.dimension !== key), { dimension: key, op: "eq", value: "x" }];
    else t[slot] = key;
    if (slot === "measures" && key === q.measure) return;
    if (slot === "dimension" && t.by === key) delete t.by;
    const v = await explain(who, t);
    out[key] = v.ok ? { ok: true } : { ok: false, code: v.code, error: v.error };
  }));
  return out;
}

// Who works in this programme is no public list. Whom somebody may send to is asked at /people, which share answers for that person. The pages here
// use nobody from /options, and from /roles only the menu of demo people, which exists for whoever isn't signed in. The path is read the way share reads it.
function noList(req, to, base, raw) {
  if (base !== up.share || req.method !== "GET") return raw;
  let p; try { p = decodeURIComponent(new URL(to).pathname).replace(/(.)\/$/, "$1"); } catch { return raw; }
  if (p !== "/options" && !(p === "/roles" && req.person)) return raw;
  const { people, ...d } = JSON.parse(raw.toString("utf8")); return Buffer.from(JSON.stringify(d.roles ? { ...d, roles: noPeople(d.roles) } : d));
}
async function proxy(req, res, base, rest) {
  try {
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : req;
    const headers = { ...passOn(req), "x-app": "v1" };
    for (const h of ["content-type", "accept"]) if (req.headers[h]) headers[h] = req.headers[h];
    const to = base + rest, r = await fetch(to, { method: req.method, headers, body, redirect: "manual", duplex: body ? "half" : undefined, signal: AbortSignal.timeout(90000) });
    // Never followed here. Only an address on this same site goes back to the browser, which then asks for it as the person it is.
    if (r.status >= 300 && r.status < 400) { await r.body?.cancel().catch(() => {}); const go = onward(r.headers.get("location"), process.env.PUBLIC ?? process.env.APP_URL ?? "http://127.0.0.1:8518"); if (!go) return send(res, 404, { error: "There is nothing at this address." }); res.writeHead(r.status, { location: go, "cache-control": "no-store" }); return res.end(); }
    const h = { "cache-control": "no-store" }, raw = noList(req, to, base, Buffer.from(await r.arrayBuffer())), z = /json|text/.test(r.headers.get("content-type") ?? "") ? pack1(req, raw) : { b: raw, h: {} };
    for (const k of ["content-type", "content-disposition"]) if (r.headers.get(k)) h[k] = r.headers.get(k);
    res.writeHead(r.status, { ...h, ...z.h });
    res.end(z.b);
  } catch { send(res, 503, { error: "That service is not running", down: true }); }
}
const alive = async (base, p) => { try { const r = await ours(base + p, { signal: AbortSignal.timeout(2500) }); return r.ok ? await r.json().catch(() => true) : null; } catch { return null; } };

async function file(req, res, base, rel, spa, cache) {
  if (await serve(req, res, base, rel, cache) || (spa && await serve(req, res, base, "index.html"))) return;
  send(res, 404, { error: "not found" });
}

// ---- Home and Ask: a summary of the pack built once, and one answer at a time (kept ten minutes or until the data changes)
const slimmed = new Map(); const kept = new Map();
async function slim(whole, who) {
  const { keys } = await getMeta(who), found = await getFindings(who, whole.version); let hit = slimmed.get(who.key);
  if (hit?.version !== whole.version || hit.found !== found || hit.keys !== keys.measures.size + "," + keys.dimensions.size) {
    const m = forPerson(whole, who, keys, found);
    const fits = {}, measures = m.measures.map(({ dims, no, ...x }) => { const f = { dims, no }; if (!dims.length) return x; fits[x.entity] ??= f; return JSON.stringify(fits[x.entity]) === JSON.stringify(f) ? x : { ...x, ...f }; });
    const tell = (l) => l.map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, noWider(v)]))), full = { ...m, dataLabel: LABEL, measures, fits, flags: tell(m.flags), issues: tell(m.issues) };
    const text = JSON.stringify(full); hit = { version: whole.version, found, keys: keys.measures.size + "," + keys.dimensions.size, text, home: JSON.stringify(forHome(full)), tag: createHash("sha1").update(text).digest("hex").slice(0, 16) };
    slimmed.delete(who.key); slimmed.set(who.key, hit); if (slimmed.size > 12) slimmed.delete(slimmed.keys().next().value);
  }
  return hit;
}
/** What Home needs and no more, for a first figure on a slow phone. The rest follows when another place opens. */
const HOME = new Set(["net_coverage", "target_achievement", "success_rate", "tasks", "households", "individuals", "undelivered", "stock_received", "days_synced", "side_effects", "referrals", "missed_rate", "refusal_rate", "sync_rate", "stock_out_days", "balance_difference", "duplicates", "net_scan_rate"]);
function forHome(m) {
  const measures = m.measures.filter((x) => HOME.has(x.key)).map(({ plain, formula, synonyms, no, ex, ...x }) => ({ ...x, .../* what makes a share one of a target */ (/coverage|target/.test(x.key) ? { plain, formula } : {}), synonyms: [], ex: Object.fromEntries(Object.keys(ex ?? {}).map((k) => [k, ex[k]])) })), level = new Map(m.dims.filter((d) => d.role === "place").map((d) => [d.key, d.level])), used = new Set(measures.map((x) => x.entity));
  const keep = (k) => !m.dims.find((d) => d.key === k)?.coded && !/^(issue|sync|sop|lga)_/.test(k), some = {};
  const places = Object.fromEntries(Object.entries(m.places).filter(([k]) => keep(k)).map(([k, l]) => [k, Object.fromEntries(Object.entries(l).filter(([, i]) => (level.get(k) ?? 0) < 5 || (some[k + i.in.ward] = (some[k + i.in.ward] ?? 0) + 1) <= 2).map(([v, i]) => [v, { in: Object.fromEntries(Object.entries(i.in).filter(([p]) => keep(p) && p !== "country")), ...(i.camps ? { camps: i.camps } : {}), ...(i.at && (level.get(k) ?? 0) <= 5 ? { at: i.at } : {}) }]))])); // positions for the map: only what this person may see at all
  const dims = m.dims.filter((d) => keep(d.key) && !/^(sop|procedure|stock)_/.test(d.key)).map(({ plain, synonyms, raw, ...d }) => ({ ...d, raw, synonyms: [], ...(d.values ? { values: d.values.length > 12 ? d.values.slice(0, 3) : d.values } : {}) })), known = new Set(dims.map((d) => d.key));
  const fits = Object.fromEntries(Object.entries(m.fits).filter(([e]) => used.has(e)).map(([e, f]) => [e, { dims: f.dims.filter((k) => known.has(k)), no: {} }]));
  return { ...m, home: true, measures: measures.map((x) => x.dims ? { ...x, dims: x.dims.filter((k) => known.has(k)) } : x), dims, places, fits, entities: [], reports: m.reports.map(({ key, title, for: f, when, answers, availability, campaignTypes, sectionsNow, sectionsTotal }) => ({ key, title, for: f, when, answers, availability, campaignTypes, sectionsNow, sectionsTotal, sections: [] })), issues: m.issues.map(({ issue_next_step, issue_known_day, issue_when, issue_where, issue_state, ...f }) => f) };
}
const VARY = "x-demo-role, x-demo-person, authorization, cookie, accept-encoding";
async function guide(req, res, what, u) {
  const m = currentModel();
  if (what === "model") { if (!m) return send(res, 503, { error: "starting" }); const who = await whoAsks(req), one = await slim(m, who), small = u.searchParams.has("home"), tag = `"${one.tag}${small ? "-home" : ""}"`; if (req.headers["if-none-match"] === tag) { res.writeHead(304, { etag: tag, "cache-control": "private, no-cache", vary: VARY }); return res.end(); } const b = await packBig(req, (small ? "home " : "model ") + who.key, one.tag, small ? one.home : one.text); res.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-cache", etag: tag, ...b.h, vary: VARY }); return res.end(b.b); }
  if (what === "services") return send(res, 200, await serviceStatus());
  if (what === "things") return send(res, 200, things());
  if (what === "explain") { const who = await whoAsks(req), r = await lens(who, `/explain?${new URLSearchParams({ q: u.searchParams.get("q") ?? "" })}`), x = await r.json().catch(() => ({})); return send(res, r.status, explained(who, x)); }
  if (what === "q") {
    const text = u.searchParams.get("q") ?? ""; let q; try { q = JSON.parse(text); } catch { return send(res, 400, { error: "not a question" }); }
    if (asksHome(q)) return send(res, 422, NO_HOMES);
    const who = await whoAsks(req); if (outside(who, q, m?.places)) return send(res, 422, OUTSIDE);
    const k = `${who.key} ${m?.version ?? ""} ${text}`; let hit = kept.get(k);
    if (!hit || Date.now() - hit.at > 600000) { hit = { at: Date.now(), v: await ask1(q, who) }; if (hit.v.code) hit.v.code = await meant(hit.v); if (hit.v.t) { kept.set(k, hit); if (kept.size > 800) kept.delete(kept.keys().next().value); } }
    return send(res, hit.v.t ? 200 : 422, hit.v);
  }
  return send(res, 404, { error: "not found" });
}
startModel(); warm(dist); warm(path.join(root, "ui/shared"));

// Parts other people own. Loaded when first asked for, so a fault in one never stops the rest of the app.
async function part(res, name, fn, ...a) {
  let m; try { m = await import(`./${name}.mjs`); if (typeof m[fn] !== "function") throw new Error(`no ${fn}() in ${name}.mjs`); } catch (e) { console.error(name, e.message); return send(res, 503, { error: "This part isn't available at the moment." }); }
  return m[fn](...a);
}
http.createServer(atBase(async (req, res) => {
  const u = new URL(req.url, "http://x"), p = u.pathname;
  try {
    if (await door(req, res)) return;
    if (p === "/lens/api/campaign" && req.method === "GET") { const { print, keys, ...m } = await getMeta(await whoAsks(req)); return send(res, 200, m); } // what the data has, never the data itself
    if (p.startsWith("/chat/")) return await part(res, "chat", "chat", req, res, p.slice(6), u);
    if (p.startsWith("/dashboards/")) return await part(res, "dashboards", "dashboards", req, res, p.slice(12));
    if (p.startsWith("/setup/")) return await part(res, "setup/index", "setupApi", req, res, p.slice(6), u);
    if (p.startsWith("/mine/")) return await part(res, "mine", "mine", req, res, p.slice(6));
    if (p === "/from-superset/moved" && req.method === "GET") return file(req, res, dist, "moved.html", false);
    if (p.startsWith("/from-superset/")) return await part(res, "superset", "superset", req, res, p.slice(15), u);
    // The same under its old name, for tabs opened before 23 December 2026. Goes when nobody calls it any more; on an address shared with Superset it never arrives here.
    if (p.startsWith("/superset/")) return await part(res, "superset", "superset", req, res, p.slice(10), u);
    if (p.startsWith("/read/")) return await part(res, "read", "readApi", req, res, p.slice(6), u);
    if (p.startsWith("/r/")) return await part(res, "read", "read", req, res, p.slice(3), u);
    if (p.startsWith("/share/")) return proxy(req, res, up.share, p.slice(6) + u.search);
    if (p.startsWith("/studio/")) {
      const what = p.slice(8), open = what === "services" || what === "catalogue", who = open ? null : await whoAsks(req), get = (k) => JSON.parse(u.searchParams.get(k));
      if (what === "pack") { const { print, keys, ...m } = await getMeta(who); return send(res, 200, { ...m, asOf: await getAsOf(), dataLabel: LABEL }); }
      if (what === "data") return send(res, 200, await getData(who, get("q"), u.searchParams.get("urgent") === "1"));
      if (what === "batch" && req.method === "POST") {
        let b = ""; for await (const c of req) { b += c; if (b.length > 1e6) return send(res, 413, { error: "too much at once" }); }
        const { queries = [], urgent } = JSON.parse(b);
        const out = lines(req, res, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
        await Promise.all(queries.map((q, i) => getData(who, q, urgent).catch((e) => ({ ok: false, code: "DOWN", error: e.message })).then((v) => out.write(JSON.stringify([i, v]) + "\n"))));
        return out.end();
      }
      if (what === "explain") return send(res, 200, explained(who, await explain(who, get("q"))));
      if (what === "valid") return send(res, 200, await valid(who, get("q"), u.searchParams.get("slot")));
      if (what === "options") { const m = await getMeta(who); if (!m.keys.dimensions.has(u.searchParams.get("field"))) return send(res, 200, []); const r = await lens(who, `/${m.boards?.[0]?.id ?? "gaps"}/options?field=${encodeURIComponent(u.searchParams.get("field"))}`); return send(res, 200, r.ok ? await r.json() : []); }
      if (what === "catalogue") return send(res, 200, catalogue());
      if (what === "services") {
        const [formats, roles] = await Promise.all([alive(up.export, "/formats"), alive(up.share, "/roles")]);
        return send(res, 200, { formats, roles: roles?.roles ? { ...roles, roles: noPeople(roles.roles) } : roles });
      }
      return send(res, 404, { error: "not found" });
    }
    if (p.startsWith("/guide/")) return await guide(req, res, p.slice(7), u);
    if (p === "/healthz") return send(res, 200, { ok: true, model: !!currentModel(), asked });
    if (p === "/healthz/rules") return await part(res, "rules-read", "answer", res);
    if (p.startsWith("/shared/")) return file(req, res, path.join(root, "ui/shared"), p.slice(8), false, /\.woff2$/.test(p) ? "public, max-age=2592000" : undefined);
    return file(req, res, dist, p === "/" ? "index.html" : p.slice(1), !path.extname(p));
  } catch (e) { if (res.headersSent) return res.end(); if (e instanceof NoOne) return send(res, e.status, { ok: false, code: e.code, error: e.message }); console.error("app:", req.url.split("?")[0], e.message); send(res, 200, { ok: false, code: "DOWN", error: "The data service could not be reached." }); }
})).listen(PORT, HOST, () => console.log(`Campaign reports on http://${HOST}:${PORT}`));
