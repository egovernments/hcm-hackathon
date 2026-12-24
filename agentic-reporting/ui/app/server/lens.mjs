// The only way to the data service. Every call names who is asking; without that it throws, so no route can forget it.
//   DATA_URL    the data service, which works out what each person may see. It is the only one: when it is away, nothing answers in its place.
//   APP_PERSON, APP_READER  who this app is when it reads the list of places, and which splits go together
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { NO_DEMO, passOn } from "./access.mjs";
import { ours } from "./ours.mjs";
import { openToPartners } from "./settings.mjs";

const SHARE = process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515";
export const DATA = process.env.DATA_URL ?? "http://127.0.0.1:8535";
/** How much this app has asked since it started: requests, and the questions inside them. */
export const asked = { requests: 0, questions: 0 };
const send = (path, init, headers) => (asked.requests++, asked.questions += init.body ? Object.keys(JSON.parse(init.body).queries ?? { one: 1 }).length : 1, ours(DATA + path, { ...init, headers: { "x-app": "v1", ...init.headers, ...headers }, signal: init.signal ?? AbortSignal.timeout(45000) }));

/** One call to the data service, for one person (from whoAsks). There is no other way to ask for figures. */
export function callData(who, path, init = {}) {
  if (!who?.key || !who.headers || !Object.keys(who.headers).length) throw new Error("A data call without a person");
  return send(path, init, who.headers);
}

// ---- the app itself. It may learn what exists, never what it came to. Its two identities stay inside this file.
const self = (id) => ({ "x-demo-role": id.split("-")[0], "x-demo-person": id });
/** How this app itself reads what exists: as two demo people (today), or with its own account, which gets names and descriptions and never a figure (APP_ACCOUNT=1, and always when there are no demo people). */
export const OWN_ACCOUNT = NO_DEMO || process.env.APP_ACCOUNT === "1";
const PLACES = self(process.env.APP_PERSON ?? "national"), WORDS = self(process.env.APP_READER ?? "analyst");
/** The data service's own description, and whether a question makes sense: words only, no records. */
export function describe(path, by = "words") {
  if (!/^\/api\/\w+(\/explain\?.*)?$/.test(path)) throw new Error("The app may only read descriptions");
  return send(path, {}, OWN_ACCOUNT ? ticket("words") : by === "places" ? PLACES : WORDS);
}
/** This app's two accounts at the data service. Each proves itself with a ticket that lasts a minute, signed with a key only this server can read. */
const ACCOUNTS = { places: { kid: "v1-1", file: process.env.PLACES_KEY ?? new URL("../state/v1-places.key.pem", import.meta.url) }, words: { kid: "v1-2", file: process.env.WORDS_KEY ?? new URL("../state/v1-words.key.pem", import.meta.url) } };
function ticket(may) {
  const a = ACCOUNTS[may]; a.key ??= createPrivateKey(readFileSync(a.file));
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000), t = `${b({ alg: "EdDSA", typ: "service+jwt", kid: a.kid })}.${b({ iss: "app", aud: "campaign-data", sub: "service:v1-" + may, tenant: "HCMDEMO", iat: now, exp: now + 60 })}`;
  return { authorization: `Service ${t}.${sign(null, Buffer.from(t), a.key).toString("base64url")}` };
}
/** The names of all places, by level: names, levels and parents, nothing else. */
export async function placeNames() {
  const r = await send("/api/campaign/places", {}, ticket("places")), d = await r.json().catch(() => ({}));
  if (!r.ok || !Array.isArray(d.places)) throw new Error(`The list of places: ${r.status} ${d.code ?? ""}`);
  return d.places;
}
/** What exists, from this app's own account: campaigns with their days, cycles, states and districts; the values of splits everyone may use; which measures have records. No counts. */
let listed = { at: 0, d: null, wait: null };
export async function whatExists(age = 30000) {
  if (listed.d && Date.now() - listed.at < age) return listed.d;
  return listed.wait ??= (async () => { try {
    const r = await send(`/api/campaign/lists`, {}, ticket("words")), d = await r.json().catch(() => ({}));
    if (!r.ok || !Array.isArray(d.campaigns) || !d.values || !d.measures || !d.dataVersion || !d.policyVersion) throw new Error(`The list of what exists: ${r.status} ${d.code ?? ""}`);
    listed.at = Date.now(); return listed.d = d;
  } finally { listed.wait = null; } })();
}
/** The same questions placeList answers, answered from that list. Null when the list doesn't say: then the page reads it as the person, or shows less. Sizes are only "there is some". */
export function fromList(d, q) {
  const has = d.measures[q.measure], C = d.campaigns, mark = `${d.dataVersion} ${d.policyVersion}`, rows = (l) => ({ mark, rows: l });
  if (!has || (q.filters ?? []).length) return null;
  const mine = C.filter((c) => has.includes(c.name));
  if (q.kind === "value") return rows([[1, 1]]);
  const days = (x) => (x.firstDay && x.lastDay ? [x.firstDay, x.lastDay] : []); // one of the two alone would pass for the other
  if (q.kind === "series") return !q.by ? rows(days(d).map((v) => [v, 1, 1])) : q.by === "campaign" ? rows(mine.flatMap((c) => days(c).map((v) => [v, c.name, 1, 1]))) : null;
  if (q.kind !== "breakdown") return null;
  if (q.dimension === "campaign") { const by = !q.by ? null : q.by === "cycle" ? (c) => c.cycles : q.by === "campaign_type" ? (c) => c.type ? [c.type] : [] : undefined; return by === undefined ? null : rows(mine.flatMap((c) => by ? by(c).map((v) => [c.name, v, 1, 1]) : [[c.name, 1, 1]])); }
  const level = ["state", "lga"].indexOf(q.dimension);
  if (level >= 0 && q.by === "campaign") return rows(mine.flatMap((c) => c.places.map((p) => p.split("/")).filter((p) => p.length === level + 1).map((p) => [p[level], c.name, 1, 1])));
  if (q.by || !Array.isArray(d.values[q.dimension])) return null;
  return rows(d.values[q.dimension].map((v) => [String(v), 1, 1]));
}
/** How big, in steps of about a fifth: enough to tell nothing from something and more from less. */
const step = (v) => typeof v !== "number" || !(v > 0) ? 0 : Math.ceil(Math.log2(v + 1) * 4) / 4;
/** Which places, campaigns and days exist, as [name, second name, rough size, rough count]. Figures and single positions are dropped here. */
export async function placeList(pack, queries, now) {
  if (OWN_ACCOUNT) { const d = await whatExists(); return queries.map((q) => fromList(d, q)); }
  const r = await send(`/api/${pack}/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ now, queries: Object.fromEntries(queries.map((q, i) => ["q" + i, q])) }), signal: AbortSignal.timeout(60000) }, PLACES);
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`The data service answered ${r.status}`);
  return queries.map((q, i) => {
    const x = d.results?.["q" + i]; if (!x?.ok) { if (x?.kind === "refused") return null; throw new Error(x?.error ?? "no answer"); }
    const mark = createHash("sha1").update(JSON.stringify(x.data)).digest("hex"); // changes when the data does
    if (q.kind === "points") { const at = new Map(); for (const p of x.data.records) { const v = p[q.label], la = +p.lat, lo = +p.lon; if (v == null || !Number.isFinite(la) || !Number.isFinite(lo)) continue; const a = at.get(v) ?? [0, 0, 0]; a[0] += la; a[1] += lo; a[2]++; at.set(v, a); } return { mark, pins: [...at].map(([v, [la, lo, n]]) => [String(v), +(la / n).toFixed(4), +(lo / n).toFixed(4), n >= 5]) }; }
    if (!x.data.rows) return { mark, rows: [] };
    return { mark, rows: x.data.rows.map((y) => [...(q.kind === "value" ? [] : [String(y.group ?? "")]), ...(q.by ? [String(y.series ?? "")] : []), step(y.value), step(y.count)]) };
  });
}

const known = new Map();
/** Who is asking, with the rights the share service gives them. `key` is made from the person and everything they may do, so it changes when a right changes, and is part of every cache key.
    Throws NoOne when nobody is named or the rights can't be read: then nothing is answered. */
export async function whoAsks(req) {
  const headers = passOn(req); if (!Object.keys(headers).length) throw new NoOne(401, "NO_PERSON", "Say who is asking first.");
  const id = createHash("sha256").update(JSON.stringify(headers)).digest("hex").slice(0, 24); let k = known.get(id);
  if (!k || (Date.now() - k.at > 60_000 && !k.wait)) {
    const old = k; k = { at: old?.at ?? 0, who: old?.who };
    k.wait = (async () => {
      let r, d; try { r = await ours(SHARE + "/me", { headers: { ...headers, "x-app": "v1" }, signal: AbortSignal.timeout(8000) }); d = await r.json(); } catch { r = null; }
      if (r?.ok && d?.me) { const a = d.me.area?.code ?? null, area = a === "*" ? null : a?.split("|") ?? []; k.at = Date.now(); k.bad = undefined; const { signIn, ...rights } = d.me; k.who = { headers, role: d.me.role, id: d.me.id, area, sql: d.me.limits?.sql !== false && d.me.role !== "partner", key: createHash("sha256").update(JSON.stringify(rights)).digest("hex").slice(0, 24) }; }
      else if (r && r.status < 500) { k.who = undefined; k.bad = new NoOne(r.status === 200 ? 403 : r.status, "NOT_PERMITTED", d?.error?.message ?? "This person may not see the data."); }
      else if (!k.who || Date.now() - k.at > 600_000) { k.who = undefined; k.bad = new NoOne(503, "BUSY", "Your access could not be checked just now."); }
      k.wait = null;
    })();
    known.set(id, k); if (known.size > 500) known.delete(known.keys().next().value);
  }
  if (k.wait) await k.wait;
  if (!k.who) { known.delete(id); throw k.bad; }
  if (k.who.role === "partner" && !openToPartners()) throw new NoOne(503, "BUSY", "Reports for partners can't be opened just now. Try again in a few minutes."); // nobody can say what is open to them
  return k.who;
}
export class NoOne extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }

/** What a refusal from the data service means, whatever its shape. */
export function refused(status, d) {
  if (status === 503) return { ok: false, kind: "failed", code: "BUSY", error: "The data service is reading new rules. Try again in a few seconds." };
  const e = d?.error, code = status === 401 || status === 403 ? "NOT_PERMITTED" : d?.code ?? e?.code;
  return { ok: false, kind: code ? "refused" : "failed", code, error: (typeof e === "string" ? e : e?.message) ?? `The data service answered ${status}` };
}
const LEVEL = { country: 0, state: 1, lga: 2, district: 2, ward: 3 };
/** Does a question name a place outside this person's area? The data service answers such a question with nothing, which reads as "none recorded". */
export function outside(who, q, places) {
  if (!who.area) return false;
  return (q?.filters ?? []).some((f) => {
    const lv = LEVEL[f.dimension]; if (!lv || !["eq", "in"].includes(f.op ?? "eq")) return false; const vs = [f.value].flat().map(String);
    return !vs.some((v) => lv <= who.area.length ? v === who.area[lv - 1] : !places?.[f.dimension]?.[v] || inArea(Object.values(places[f.dimension][v].in), who.area));
  });
}
/** A figure for one ward, listed under its district's name, reads as the district's. So a place wider than what was counted carries
    the name of what was counted: "Belepim, Triavizu only". It looks at the person's own area and at the places the question is limited to. */
export function partOf(who, dimension, q) {
  const lv = LEVEL[dimension]; if (lv === undefined) return (v) => v;
  const named = (q?.filters ?? []).filter((f) => LEVEL[f.dimension] > lv && ["eq", "in"].includes(f.op ?? "eq")).sort((a, b) => LEVEL[b.dimension] - LEVEL[a.dimension])[0], vs = named && [named.value].flat().map(String), own = who.area && lv < who.area.length ? who.area.at(-1) : null;
  const what = vs && (!own || LEVEL[named.dimension] > who.area.length) ? (vs.length > 2 ? `${vs.length} places` : vs.join(" and ")) : own;
  return what ? (v) => v == null || String(v).startsWith("(") ? v : `${v}, ${what} only` : (v) => v;
}

const inArea = (values, area) => area.every((a) => values.includes(a));
/** Which of these names a typed question names, or "". The server compares, so the names stay here; the person only hears about the one they typed. */
export const namesElsewhere = (names, text, norm) => { const t = ` ${norm(String(text ?? "").slice(0, 2000))} `; return (names ?? []).find((v) => { const n = norm(v); return n.length > 2 && t.includes(` ${n} `); }) ?? ""; };
/** The description of the data as one person may have it: places on the way to and inside their own area, findings from there,
    and no figure for the whole campaign unless they see all of it. An empty area list means nothing is theirs.
    `elsewhere` holds the names from outside that area. It is for this server only and never goes to a browser: see slim() and namesElsewhere(). */
export function forPerson(whole, who, own, found) {
  const keep = (l, k) => own ? l.filter((x) => own[k].has(x.key) || (x.availability && x.availability !== "now")) : l;
  const { values, ...theirs } = found ?? {}, { policy, ...words } = whole; // what this app knows about its own list stays here
  const m = { ...words, ...theirs, measures: keep(whole.measures, "measures"), dims: keep(whole.dims, "dimensions").map((d) => values?.[d.key] ? { ...d, values: values[d.key] } : d), places: own ? Object.fromEntries(Object.entries(found?.places ?? whole.places).filter(([k]) => own.dimensions.has(k))) : whole.places };
  if (who.area === null) return m;
  const { area, role } = who, partner = role === "partner", deep = area.length;
  const level = new Map(m.dims.filter((d) => d.role === "place").map((d) => [d.key, d.level])), places = {};
  for (const [k, l] of Object.entries(m.places)) {
    const lv = level.get(k) ?? 9; if (partner && lv > 2) continue;
    places[k] = Object.fromEntries(Object.entries(l).filter(([v, i]) => {
      if (lv === 0) return true; const up = [...Object.values(i.in ?? {}), v];
      return lv < deep ? area.slice(0, lv).includes(v) : deep > 0 && inArea(up, area);
    }));
  }
  const mine = (f) => !partner && deep > 0 && inArea(Object.values(f), area.slice(0, deep));
  // The checks name a ward only; its place in the tree says whose it is.
  const wards = new Set(Object.entries(places).filter(([k]) => level.get(k) >= Math.max(deep, 1)).flatMap(([, l]) => Object.keys(l)));
  const all = [1, 2, 3].flatMap((n) => m.dims.filter((d) => d.role === "place" && d.level === n && !d.coded && !/_/.test(d.key)).flatMap((d) => Object.keys(m.places[d.key] ?? {}).filter((v) => !places[d.key]?.[v])));
  // Campaigns that never ran in the area are left out as well, with their days. Where the places don't say which ran there, all stay.
  const ran = new Set(Object.entries(places).filter(([k]) => level.get(k) >= Math.max(deep, 1)).flatMap(([, l]) => Object.values(l).flatMap((i) => i.camps ?? []))), here = (c) => !ran.size || ran.has(c);
  return { ...m, limited: true, elsewhere: [...new Set(all)], ...(m.periods && { periods: m.periods.filter((p) => here(p.campaign)) }), places, flags: partner ? [] : m.flags.filter((f) => mine(f) || (f.area && !Object.keys(f).some((k) => level.get(k) === 1) && wards.has(f.area))), issues: m.issues.filter(mine),
    // Which campaigns have the number, not what it came to.
    measures: m.measures.map((x) => ({ ...x, example: x.example && {}, ex: x.ex && Object.fromEntries(Object.keys(x.ex).filter(here).map((k) => [k, {}])) })),
    dims: m.dims.map((d) => d.key === "campaign" && d.values ? { ...d, values: d.values.filter(here) } : d.values && (d.role === "team" || /(^|_)(who|place|from|to|where|spot|reason)$/.test(d.key) || d.values.length > 40) ? { ...d, values: undefined } : d) };
}
