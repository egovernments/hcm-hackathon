// The reading pages: everything under /r/. A finished report as one small page, made here so nothing else has to load first.
//   GET  /r/<report id>                a saved report            /r/<campaign>, such as /r/smc-2026: the end-of-campaign report
//   GET  /r/<either>?place=State/District   one place in it        /r/draft: the draft in this browser   /r/draft?from=<id>: one Superset made
//   GET  /r/campaigns[.json]           completed campaigns, as a page or for the HCM console; /r/completed.mjs and .css are the part itself
//   POST /r/<report>?download          a PDF, Word or Excel file, made by the sharing service so role limits and the activity list apply
//   GET  /r/files/<job>[?save]         is it ready, and the file itself
//   GET  /read/campaigns.json and the two files again, for anyone who looks there
// Who is asking comes from access.mjs' headers when they are there, else from the page's own cookie. The sharing service (8515) says
// what that person may open and which area is theirs; the figures come from the data service (8510) and are cut to that area here.
import { inPage } from "./base.mjs";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { NO_DEMO, passOn } from "./access.mjs";
import { boardHref } from "./dashboards.mjs";
import { rightly, some } from "./none.mjs";
import { laidOut } from "./from-template.mjs"; import { paperPage } from "../src/read/paper.mjs"; import { mapFigure } from "../src/read/map.mjs";
import { NoOne, callData, whoAsks } from "./lens.mjs";
import { askJson, asksOf } from "./ask-report.mjs";
import { NotThis, closerMark, lookCloser } from "./drill.mjs";
import { oneValue } from "./onevalue.mjs"; import { noFile } from "./no-file.mjs";
import { split } from "./ask-many.mjs";
import { aboutCycle, untimed } from "../src/untimed.mjs";
import { lowActivityOf, withRecords, withoutZeros } from "./missing.mjs";
import { whereStarted } from "../src/read/started.mjs";
import { STATES, placeState } from "../../../app/catalogue/place-state.mjs";
import { anomalySentence } from "../../../app/catalogue/anomalies.mjs";
import { applyRange, isRange, rangeOf, withRange } from "../../../services/share/ranges.mjs"; // the same dates as the messages about a report
import { ID } from "./drafts.mjs"; import { draftOf } from "./mine.mjs";
import { inbox, unreadCount } from "./inbox.mjs";
import { ours } from "./ours.mjs";
import { fromModel, mayRead } from "../src/superset/draft.ts";
import { onlyThere, plain } from "../src/superset/plain.ts";
import { canDraw } from "../src/read/map.mjs";
import { KINDS, REASONS, STATUS, WORD, makeFacts, n, pct } from "../src/read/facts.mjs";
import { anomalyCard, DAILY, askBox, campaignPicture, campaignsPage, day, firstFigure, firstPlaces, allChecks, frame, messagePage, moment, partList, placeHref, placePage, reportPage, shortSpan, span, unread } from "../src/read/html.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), own = path.resolve(here, "../src/read"), shared = path.resolve(here, "../../shared");
const V1 = { "x-app": "v1" }; // the sharing service asks which app is calling
const SHARE = process.env.SHARE ?? process.env.SHARE_URL ?? "http://127.0.0.1:8515", BRIDGE = process.env.BRIDGE ?? process.env.BRIDGE_URL ?? "http://127.0.0.1:8521";
const CATALOGUE = path.resolve(here, "../../../app/catalogue/catalogue.json");
const FRESH = Number(process.env.READ_FRESH ?? 5 * 60e3), EVERY = 2 * FRESH;
let book = { t: 0 }; // the catalogue: what each measure does with dates, and when each campaign's cycles were
function catalogue() { try { const t = statSync(CATALOGUE).mtimeMs; if (t !== book.t) book = { t, c: JSON.parse(readFileSync(CATALOGUE, "utf8")) }; } catch { /* the last one will do */ } return book.c ?? { measures: [], periods: [] }; }
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

class Say extends Error { constructor(status, title, text) { super(text); this.status = status; this.title = title; } }
const DOWN = () => new Say(503, "We can't reach the data right now", "Your reports are safe. Try again in a minute.");

// ---- the data service: several questions in one request, since too many small ones get refused
// Every question goes through callData() as the person reading, so the data service itself limits the answer. Nothing is read when nobody asks,
// and everything kept is kept under `key`, which stands for one person with one set of rights.
async function questions(given, now, key, again = true) {
  const { sent: queries, whole } = split(given), keys = Object.keys(queries), out = {};
  await Promise.all(chunks(keys, 3).map(async (l) => { // side by side: inside one request they are answered in turn
    const some = Object.fromEntries(l.map((k) => [k, queries[k]]));
    const r = await callData(key, "/api/campaign/query", { method: "POST", headers: { "content-type": "application/json", "x-app": "reading" }, body: JSON.stringify({ now, queries: some }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`the data service answered ${r.status}`);
    Object.assign(out, (await r.json()).results);
  }));
  // A busy service drops a question now and then. Ask those once more; a refusal is an answer, so it stays.
  const lost = again ? keys.filter((k) => !out[k]?.ok && out[k]?.kind !== "refused") : [];
  if (lost.length) { await new Promise((ok) => setTimeout(ok, 400)); Object.assign(out, await questions(Object.fromEntries(lost.map((k) => [k, queries[k]])), now, key, false)); }
  return whole(out);
}
const must = (r, what) => { if (!r?.ok) throw Object.assign(new Error(`${what}: ${r?.error ?? "no answer"}`), r?.kind === "refused" ? { refused: "The data can't be split that way." } : {}); if (r.data.truncated) throw new Error(`${what}: the answer was cut short`); return r.data; };
const LATER = "2100-01-01T00:00:00Z", chunks = (l, k) => Array.from({ length: Math.ceil(l.length / k) }, (_, i) => l.slice(i * k, i * k + k));
const ISSUE = ["state", "lga", "ward", "facility", "cycle", "issue_theme", "issue_place", "issue_finding", "issue_next_step"], NEWER = ["issue_finding_own"]; // the note without the whole campaign's figure

const lists = new Map(); // the campaigns each person has, when the catalogue has no list
async function campaigns(r) {
  const known = [...new Map((catalogue().periods ?? []).map((p) => [p.campaign, { name: p.campaign, type: p.campaignType, id: slug(p.campaign) }])).values()];
  if (known.length) { labels(r); return known; } // names only; whether any of it is this person's shows when they open it
  const was = lists.get(r.key.key); if (was && Date.now() - was.at < EVERY) return was.list;
  labels(r); // needed next, so ask at the same time
  let list; try { const rows = must((await questions({ c: { kind: "breakdown", dimension: "campaign", by: "campaign_type", measure: "records", limit: 200 } }, LATER, r.key)).c, "campaigns").rows;
    list = [...new Map(rows.map((x) => [x.group, { name: x.group, type: x.series, id: slug(x.group) }])).values()]; store(lists, r.key.key, { at: Date.now(), list });
  } catch (e) { console.error("read: campaigns:", e.message); list = was?.list; if (!list) throw DOWN(); }
  return list;
}
const store = (map, k, v, most = 200) => { map.delete(k); map.set(k, v); while (map.size > most) map.delete(map.keys().next().value); return v; };
const PLACES = ["state", "lga", "ward", "facility"], STATE_COLUMNS = ["place_state", "place_start_date", "place_start_moved_to", "place_logins_known"];

/** SHARES. The page shows the share the data service gives for each place, dates and filters, and never works it out itself, except:
    1. two wards that carry the same name: the service's list of wards can't tell them apart.
    2. older data without a figure for it (no `achievement_cycle_N`), and more than one state in a list without a total.
    Beside the share, two more divisions stay, and neither is shown as a place's share: how much one silent facility moves a share (facts.mjs, because), and each reason's part of all reasons. */
const sharesOf = (K, cycles) => ({ [K.share]: "share", ...Object.fromEntries(cycles.map((c) => ["achievement_cycle_" + c, "share_cycle_" + c])) });
const putShares = (names, x, first, row) => { for (const [k, as] of Object.entries(names)) { const v = k === first ? row.value : row.values?.[k]; if (v !== undefined) x[as] = v; } return x; };
/** One campaign's counts for every place this person may see, for the dates and filters of `scope` or the whole campaign, and its issue log if they have one and it fits those dates. Our sums must equal the service's own total, or we would show two truths. */
async function readCampaign({ name, type }, r, scope) {
  const K = KINDS[type]; if (!K) throw new Error(`don't know how to count a campaign of type ${type}`); // never guess: another type's target gives a wrong share
  const base = [{ dimension: "campaign", op: "eq", value: name }], where = [...base, ...(scope?.places ?? [])], filters = [...where], time = scope?.from ? { time: timeOf(scope) } : {}, cycles = scope?.from ? [] : K.cycles, { keys: has } = await labels(r); if (!has.size) throw new Error("no description of the data");
  const rename = (k) => k === K.target ? "target" : k === K.done ? "treated" : k === K.outside ? "outside" : k === K.unseen ? "unseen" : k.replace("treated_in_coverage_cycle_", "inside_cycle_");
  const extra = [K.outside, K.unseen].filter((k) => has.has(k)), counts = [K.target, K.done, "records", ...Object.keys(REASONS), "died", ...extra], kept = has.has("facility") ? await byFacility() : await byTotals();
  // The second lock: the service has already limited the answer, and this drops anything outside the person's area all the same.
  const mine = (p) => !r.area || p === r.area || p.startsWith(r.area + "/"), pathOf = (i) => PLACES.map((k) => i[k]).filter(Boolean).join("/"), over = kept.places.filter((p) => !mine(p.path) && !r.area.startsWith(p.path + "/")).length;
  if (over) console.error(`read: the data service gave ${r.me.role} ${over} places outside their area; dropped`);
  return { campaign: name, type, ...kept, ...(scope?.from ? { scoped: true, from: scope.from, upTo: scope.to } : {}), ...(scope?.places ? { about: several(scope.places, kept.places) } : {}), places: kept.places.filter((p) => mine(p.path)).sort((a, b) => a.path < b.path ? -1 : 1), issues: kept.issues.filter((i) => mine(pathOf(i))), ...(kept.spots ? { spots: kept.spots.filter((x) => mine(x.path)) } : {}), ...(kept.quiet ? { quiet: { ...kept.quiet, of: kept.quiet.of.filter((x) => mine(x.path)) } } : {}) };

  async function byFacility() {
    // Which communities sent nothing in the last cycle, and why, once the data service has it for this person. Its own state says if someone signed in; the date of a login is never asked for.
    const cycle = !cycles.length && !scope?.cycles ? null : scope?.cycles ? scope.cycles.at(-1) : "Cycle " + cycles.at(-1), states = cycle && STATE_COLUMNS.every((k) => has.has(k));
    const checked = !scope?.from || scope.cycles, inside = extra.length ? cycles.map((c) => "treated_in_coverage_cycle_" + c).filter((k) => has.has(k)) : [], columns = [...ISSUE, ...NEWER].filter((k) => has.has(k));
    const wanted = [...new Set([...counts, ...cycles.flatMap((c) => ["target_cycle_" + c, "treated_cycle_" + c]), ...inside])], groups = chunks(wanted, 5), shares = Object.fromEntries(Object.entries(sharesOf(K, cycles)).filter(([k]) => has.has(k))), [lead, ...rest] = Object.keys(shares), share = { measure: lead, ...(rest.length ? { measures: rest } : {}), filters, ...time };
    // On its own: when this list is refused, only its card is missing.
    const still = states ? questions({ quiet: { kind: "rows", entity: "sync_cycles", columns: ["facility", ...STATE_COLUMNS], limit: 1000, filters: [...where, { dimension: "cycle", op: "eq", value: cycle }, { dimension: "place_state", op: "neq", value: STATES.data }] } }, LATER, r.key).catch((e) => ({ quiet: { error: e.message } })) : null;
    // Where the health facilities are, for the map. Asked on its own: without it only the map is missing. Partners never come here, and the service refuses it to them as well.
    const pins = questions({ pins: { kind: "points", entity: "facility_cycles", label: "facility", color: "check_share_band_campaign", limit: 1000, filters: where } }, LATER, r.key).then((x) => must(x.pins, "map").records).catch((e) => { console.error("read: map:", e.message); return null; });
    const a = await questions({
      where: { kind: "rows", entity: "facility_cycles", columns: PLACES, limit: 1000, filters: where },
      ...(checked ? { issues: { kind: "rows", entity: "issues", columns, limit: 1000, filters: scope?.from ? [...where, { dimension: "cycle", op: "in", value: scope.cycles }] : where } } : {}),
      ...(lead ? { all: { kind: "value", ...share }, ...Object.fromEntries(PLACES.map((d) => ["share " + d, { kind: "breakdown", dimension: d, limit: 500, ...share }])) } : {}),
      days: { kind: "series", measure: "records", grain: "day", filters: base }, total: { kind: "value", measure: K.target, measures: [K.done, "records", K.share], filters, ...time },
      ...Object.fromEntries(groups.map((g, i) => ["m" + i, { kind: "breakdown", dimension: "facility", measure: g[0], ...(g.length > 1 ? { measures: g.slice(1) } : {}), limit: 500, filters, ...time }])),
    }, LATER, r.key);
    const spots = new Map(); for (const x of must(a.where, "places").records) { const w = PLACES.map((k) => x[k]), was = spots.get(x.facility); if (was && was.join() !== w.join()) throw new Error("two facilities share the name " + x.facility); spots.set(x.facility, w); }
    const names = wanted.map(rename), places = new Map(), values = new Map([...spots.keys()].map((f) => [f, {}]));
    groups.forEach((g, i) => { for (const row of must(a["m" + i], "counts").rows) { const v = values.get(row.group); if (!v) throw new Error("no place for " + row.group); g.forEach((k, j) => { v[rename(k)] = (j ? row.values?.[k] : row.value) ?? 0; }); } });
    for (const [f, v] of values) spots.get(f).forEach((name, depth, trail) => {
      const p = trail.slice(0, depth + 1).join("/"); if (!places.has(p)) places.set(p, { name, level: PLACES[depth], path: p, parent: trail.slice(0, depth).join("/"), ...Object.fromEntries(names.map((c) => [c, 0])) });
      for (const c of names) places.get(p)[c] += v[c] ?? 0;
    });
    const all = [...places.values()], total = must(a.total, "total").rows[0], sum = (k) => all.reduce((s, p) => s + (p.level === "state" ? p[k] : 0), 0);
    if (!total) return scope ? { places: all, issues: [], unchecked: true, ...daysOf() } : { places: [], issues: [] };
    for (const [k, v] of [["target", total.value], ["treated", total.values[K.done]], ["records", total.values.records]]) if (Math.abs(sum(k) - (v ?? 0)) > .5) throw new Error(`${k}: our sum ${sum(k)}, the service says ${v}`);
    // Once the data leaves places with no target out of its own share, ours has to be the same number.
    if (extra.length && total.value && Math.abs((sum("treated") - sum("outside")) / sum("target") - total.values[K.share]) > .0005) throw new Error("our share of the target is not the service's");
    if (lead) for (const d of PLACES) { const l = Map.groupBy([...places.values()].filter((p) => p.level === d), (p) => p.name); for (const row of must(a["share " + d], "shares").rows) { const at = l.get(row.group); if (!at) throw new Error("no place for " + row.group); if (at.length === 1) putShares(shares, at[0], lead, row); } }
    const together = lead ? { total: putShares(shares, {}, lead, must(a.all, "share").rows[0] ?? {}) } : {};
    const order = (i) => columns.map((k) => i[k] ?? "").join("|");
    a.quiet = (await still)?.quiet; const at = new Map(((await pins) ?? []).filter((x) => spots.has(x.facility) && typeof x.lat === "number" && typeof x.lon === "number").map((x) => [x.facility, x])); // the place only; the colour comes from the same share as the page
    const mapped = at.size ? { spots: [...at].map(([f, x]) => ({ path: spots.get(f).join("/"), lat: x.lat, lon: x.lon })) } : {};
    if (states && !a.quiet?.ok) console.error("read: places without records:", a.quiet?.error);
    const quiet = states && a.quiet?.ok ? { cycle, of: a.quiet.data.records.filter((x) => spots.has(x.facility)).map((x) => ({ path: spots.get(x.facility).join("/"), records: 0, startDate: x.place_start_date, movedTo: x.place_start_moved_to, firstLogin: x.place_state === STATES.silent ? "2000-01-01" : null, loginsKnown: x.place_logins_known === "Yes" })) } : null;
    return { ...daysOf(), ...mapped, ...together, quiet, places: all, ...(checked ? {} : { unchecked: true }), issues: !checked ? [] : must(a.issues, "issues").records.sort((x, y) => x.cycle.localeCompare(y.cycle) || order(x).localeCompare(order(y))) };
    function daysOf() { const d = must(a.days, "days").rows.map((x) => String(x.group).slice(0, 10)).sort(); return { from: d[0], upTo: d.at(-1) }; }
  }
  /** Someone who gets totals only: states and districts, no days and no issue log. A count that is too small to show comes as null, and stays null: it is not zero. */
  async function byTotals() {
    const fromShare = (target, share) => target > 0 && share > 0 ? Math.round(target * share) : null;
    if (scope?.from && !scope.cycles) throw Object.assign(new Error("totals have no days"), { refused: "Partner figures are kept for whole cycles, not for single days." });
    if (scope?.from) filters.push({ dimension: "cycle", op: "in", value: scope.cycles });
    const groups = chunks([...counts, K.share].filter((k) => has.has(k)), 5), q = {}, by = (dimension, g, f = []) => ({ kind: "breakdown", dimension, measure: g[0], ...(g.length > 1 ? { measures: g.slice(1) } : {}), limit: 500, filters: [...filters, ...f] });
    for (const d of ["state", "lga"]) { groups.forEach((g, i) => { q[`${d} ${i}`] = by(d, g); }); for (const c of cycles) q[`${d} c${c}`] = by(d, [K.target, K.done, ...(has.has(K.share) ? [K.share] : [])], [{ dimension: "cycle", op: "eq", value: "Cycle " + c }]); }
    if (has.has(K.share)) for (const c of [0, ...cycles]) q["all " + c] = { kind: "value", measure: K.share, filters: [...filters, ...(c ? [{ dimension: "cycle", op: "eq", value: "Cycle " + c }] : [])] };
    const [a, up] = await Promise.all([questions(q, LATER, r.key), questions({ up: { kind: "breakdown", dimension: "lga", by: "state", measure: K.target, limit: 500, filters: where } }, LATER, r.key)]);
    const stateOf = new Map(must(up.up, "places").rows.map((x) => [x.group, x.series])), places = new Map();
    const at = (d, name) => { const parent = d === "lga" ? stateOf.get(name) : ""; if (parent === undefined) throw new Error("no state for " + name); const path = d === "lga" ? `${parent}/${name}` : name; if (!places.has(path)) places.set(path, { name, level: d, path, parent }); return places.get(path); };
    for (const d of ["state", "lga"]) {
      groups.forEach((g, i) => { for (const row of must(a[`${d} ${i}`], "counts").rows) g.forEach((k, j) => { at(d, row.group)[rename(k)] = (j ? row.values?.[k] : row.value) ?? null; }); });
      for (const c of cycles) for (const row of must(a[`${d} c${c}`], "cycles").rows) Object.assign(at(d, row.group), { ["target_cycle_" + c]: row.value, ["treated_cycle_" + c]: row.values?.[K.done] ?? fromShare(row.value, row.values?.[K.share]), ...(has.has(K.share) ? { ["share_cycle_" + c]: row.values?.[K.share] ?? null } : {}) });
    }
    // A count held back, because it would give away a single place, is not an empty one: the share is there. What the share stands for is all we say, and that something arrived.
    for (const p of places.values()) { p.treated ??= fromShare(p.target, p[K.share]); if (p.records === null && p.treated > 0) p.records = p.treated; if (K.share in p) p.share = p[K.share]; delete p[K.share]; }
    const all = [...places.values()];
    for (const s of all.filter((p) => p.level === "state")) for (const k of ["target", "treated"]) { const l = all.filter((p) => p.parent === s.path); if (l.every((p) => p[k] !== null) && Math.abs(l.reduce((t, p) => t + p[k], 0) - s[k]) > .5) throw new Error(`${k}: the districts of ${s.name} don't add up to its total`); }
    const mine = periodsOf(name); // totals have no days, but the catalogue knows when the cycles were
    const total = {}; if (has.has(K.share)) for (const c of [0, ...cycles]) total[c ? "share_cycle_" + c : "share"] = must(a["all " + c], "share").rows[0]?.value ?? null;
    return { from: mine[0]?.from, upTo: mine.at(-1)?.to, total, places: all, issues: [] };
  }
}

/** Several places picked by name: the place that holds them all stands for them, under their names. */
function several(filters, places) {
  const f = filters.findLast((x) => x.op === "in"), l = places.filter((p) => p.level === f.dimension && f.value.includes(p.name)), trail = l.map((p) => p.path.split("/").slice(0, -1)); let path = trail[0] ?? [];
  for (const t of trail) while (path.length && path.some((x, i) => t[i] !== x)) path = path.slice(0, -1);
  const names = l.map((p) => p.name).sort(); return { path: path.join("/"), many: l.length > 1, name: l.length > 4 ? `${l.length} ${WORD[f.dimension][1]}` : names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0] ?? "These places" };
}

// ---- the figures as each person last read them: in memory only, so nothing about anyone's area stays on disk
const held = new Map(); // rights + campaign -> { data, at, tried, wait }
const holdOf = (c, r, scope) => { const k = `${r.key.key} ${c.id} ${JSON.stringify(scope ?? null)}`; return held.get(k) ?? store(held, k, { data: null, at: null, tried: 0, wait: null }); };
function refresh(c, r, h, scope) {
  return h.wait ??= (async () => {
    const asked = new Date().toISOString();
    try { h.data = await readCampaign(c, r, scope); h.at = asked; h.refused = undefined; } catch (e) { h.refused = e.refused; console.error("read:", c.name, e.message); } finally { h.tried = Date.now(); h.wait = null; }
  })();
}
/** The figures now, read as this person. If the service is slow or away they get what they themselves last read, with its date. */
async function current(c, r, scope) {
  const h = holdOf(c, r, scope), age = () => Date.now() - Date.parse(h.at ?? 0);
  if (age() > FRESH && Date.now() - h.tried > Math.min(20e3, FRESH)) { const w = refresh(c, r, h, scope); if (!h.data) await w; else if (age() > EVERY + FRESH) await Promise.race([w, new Promise((ok) => setTimeout(ok, 4000))]); } // up to 15 minutes old: shown at once, with its time, while newer ones are read else if (!h.data && h.wait) await h.wait;
  if (!h.data && h.refused) return { refused: h.refused };
  if (!h.data) throw DOWN();
  return { data: h.data, at: h.at, stale: age() > EVERY + FRESH };
}

// ---- who is asking
let folk = { at: 0, list: [] };
async function people() {
  if (NO_DEMO) return [];
  if (Date.now() - folk.at > EVERY || !folk.list.length) try { const r = await ours(SHARE + "/roles", { headers: V1, signal: AbortSignal.timeout(4000) }), d = await r.json(); folk = { at: Date.now(), list: d.roles.flatMap((x) => x.people.map((p) => ({ id: p.id, label: p.label, role: x.key, code: p.area.code === "*" ? null : p.area.code }))) }; } catch { /* the last list will do */ }
  return folk.list;
}
async function ask(who, p, body) {
  let r, d; try { r = await ours(SHARE + p, { method: body ? "POST" : "GET", headers: { ...who, ...V1, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) }); d = await r.json(); } catch { throw new Say(503, "We can't open reports right now", "The sharing service is not answering, so we can't tell which reports are yours. Try again in a minute."); }
  if (r.ok) return d;
  throw new Say(r.status, r.status === 404 ? "This report isn't open to you" : r.status === 401 ? "Sign in to read this" : "This report can't be opened", r.status === 404 ? "It was not shared with you, or it no longer exists. Ask the person who sent it." : d.error?.message ?? "Try again in a minute.");
}
// While people are a menu, a fresh browser is the district officer here as in the app, and may ask like them. Without the menu only a signed-in person gets this far.
async function reader(req, u) {
  if (NO_DEMO && !req.person) throw new Say(401, "Sign in to read this", "Reports open for people who are signed in.");
  const list = await people(), sent = passOn(req), cookie = /(?:^|;\s*)cr_as=([\w-]{1,40})/.exec(req.headers.cookie ?? "")?.[1], as = u.searchParams.get("as");
  // A real sign-in or our own app's headers win. Without them the page is a simulation, like the rest: the address or the cookie says who.
  if (!sent.authorization && !sent["x-demo-role"]) { const p = list.find((x) => x.id === as) ?? list.find((x) => x.id === cookie) ?? list.find((x) => x.id === "district"); if (p) Object.assign(sent, { "x-demo-role": p.role, "x-demo-person": p.id }); }
  const [{ me }, key] = await Promise.all([ask(sent, "/me"), whoAsks({ headers: sent }).catch((e) => { throw e instanceof NoOne ? e.status === 503 ? DOWN() : new Say(e.status, "This isn't open to you", e.message) : e; })]);
  return { who: sent, key, me, area: me.area.code === "*" ? "" : me.area.code.replaceAll("|", "/"), list: sent.authorization ? [] : list, cookie: as === me.id ? me.id : null, known: !NO_DEMO || !!sent.authorization };
}

// ---- the report's own parts, limited by the sharing service before anything is asked
const words = new Map(); // what the data has, for one person
async function labels(r) {
  const was = words.get(r.key.key); if (was?.wait) return was.wait; if (was && Date.now() - was.at < EVERY) return was;
  const wait = readLabels(r, was); store(words, r.key.key, { ...was, at: 0, wait }); return wait;
}
async function readLabels(r, was) {
  try { const a = await callData(r.key, "/api/campaign", { headers: { "x-app": "reading" }, signal: AbortSignal.timeout(8000) }); if (!a.ok) throw new Error(`the data service answered ${a.status}`);
    const c = (await a.json()).catalogue; const ours = catalogue();
    return store(words, r.key.key, { at: Date.now(), labels: new Map([...c.dimensions, ...c.measures, ...(ours.measures ?? []).filter((m) => m.label)].map((x) => [x.key, x.label])), formats: new Map(c.measures.map((m) => [m.key, m.format])), keys: new Set([...c.dimensions, ...c.measures].map((x) => x.key)) });
  } catch (e) { console.error("read: names:", e.message); words.delete(r.key.key); return was?.keys ? was : { labels: new Map(), formats: new Map(), keys: new Set() }; }
}
const answers = new Map();
/** An empty share where records did come in means that no target was set. `had` names those shares, so the page doesn't say "no records". */
function targetless(q, raw, v) {
  if (!v?.ok || !Array.isArray(v.data?.rows)) return v; const keys = [q.measure, ...(q.measures ?? [])].filter((k) => /achievement|coverage/.test(k ?? "")), got = (r, k) => k === q.measure ? r.value : r.values?.[k];
  const id = (r) => JSON.stringify([r.group, r.series]), was = new Map(raw.data.rows.map((x) => [id(x), x])); // by name: a short list may be cut and in another order
  return { ...v, data: { ...v.data, rows: v.data.rows.map((r) => { const x = was.get(id(r)) ?? {}, had = keys.filter((k) => { if (k === "achievement_change") return (got(r, k) ?? null) === null && [1, 3].every((n) => x.values?.["treated_cycle_" + n] > 0); const c = /^achievement_cycle_(\d+)$/.exec(k)?.[1]; return (got(r, k) ?? null) === null && (c ? x.values?.["treated_cycle_" + c] : x.values?.records) > 0; }); return had.length ? { ...r, had } : r; }) } };
}
/** Places a list leaves out because they have only a few records in a cycle: named under it. Without that answer the list still shows. */
/** An area's drop-off counts the children of a clinic that sent nothing in the later cycle as lost. This asks which clinics those are, so the page can say so. */
const lostOf = (q) => { if (q.measure === "achievement_change" && q.kind === "breakdown" && ["state", "lga", "ward"].includes(q.dimension) && !q.by) return { kind: "breakdown", dimension: q.dimension, by: "facility", measure: "target_cycle_3", measures: ["achievement_cycle_3"], limit: 100, filters: [...(q.filters ?? []), { dimension: "cycles_compared", op: "eq", value: "No records in a cycle" }], ...(q.time ? { time: q.time } : {}) };
  const [, a, b] = /^dropoff_(\d)_to_(\d)$/.exec(q.measure ?? "") ?? []; return b && q.kind === "breakdown" && ["state", "lga", "ward"].includes(q.dimension) && !q.by ? { kind: "breakdown", dimension: q.dimension, by: "facility", measure: `children_not_again_${a}_${b}`, measures: ["children_seen_cycle_" + b], limit: 100, filters: [...(q.filters ?? []), { dimension: "children_cycles_compared", op: "eq", value: "No records in a cycle" }], ...(q.time ? { time: q.time } : {}) } : null; };
const withLost = (l, q, v) => { const change = q.measure === "achievement_change", cycle = change ? 3 : +/_(\d)$/.exec(q.measure ?? "")?.[1], shown = new Set((v?.data?.rows ?? []).map((r) => r.group)), lost = v?.ok && l?.ok ? (l.data.rows ?? []).filter((r) => r.value > 0 && r.series && shown.has(r.group) && (change ? (r.values?.achievement_cycle_3 ?? null) === null : !r.values?.["children_seen_cycle_" + cycle])).map((r) => ({ area: r.group, clinic: r.series, children: r.value })).sort((a, b) => b.children - a.children) : []; return lost.length ? { ...v, data: { ...v.data, lost: { cycle, change, list: lost } } } : v; };
const withLow = (l, v) => { const names = v?.ok && l?.ok ? (l.data.rows ?? []).map((x) => x.group).filter(Boolean) : []; return names.length ? { ...v, data: { ...v.data, low: names } } : v; };
async function results(sections, now, r) {
  // Kept per person: two people with different rights never share an answer.
  const need = {}, key = (s) => `${r.key.key} ${now} ${JSON.stringify(s.query)}`, fine = (s) => s.show !== "text" && !s.data && s.query?.kind && (s.query.kind !== "points" || canDraw(s));
  for (const s of sections) if (fine(s) && !(Date.now() - answers.get(key(s))?.at < FRESH)) need[key(s)] = s.query;
  const ks = Object.keys(need);
  // A share with no records behind it comes back empty, not as 0%.
  if (ks.length) try { const has = (await labels(r)).keys, sent = ks.map((k) => withRecords(need[k], (x) => has.has(x))), low = ks.map((k) => r.me.role === "partner" ? null : lowActivityOf(need[k])), gone = ks.map((k) => r.me.role === "partner" || !has.has("children_cycles_compared") || !has.has("cycles_compared") ? null : lostOf(need[k])), got = await questions(Object.fromEntries([...sent.map((x, i) => ["q" + i, x.q]), ...low.map((q, i) => ["low" + i, q]).filter(([, q]) => q), ...gone.map((q, i) => ["gone" + i, q]).filter(([, q]) => q)]), now, r.key); ks.forEach((k, i) => { const v = withLost(got["gone" + i], need[k], withLow(got["low" + i], targetless(need[k], got["q" + i], withoutZeros(need[k], sent[i].added, got["q" + i])))); if (v?.ok || v?.kind === "refused") answers.set(k, { at: Date.now(), v: v.ok ? v : { ok: false, refused: true } }); }); while (answers.size > 600) answers.delete(answers.keys().next().value); } catch (e) { console.error("read: parts:", e.message); }
  return sections.map((s) => fine(s) ? answers.get(key(s))?.v : undefined);
}
/** A report that asks its own question gets its own answer as the title. Null means: the share of the target is the answer. */
function leadOf(sections, res, F, p) {
  const i = sections.findIndex((s) => s.query?.kind === "value"), first = sections[i]?.query?.measure, v = res[i]?.data?.rows?.[0]?.value, where = p.level === "all" ? "the whole campaign" : p.name;
  if (typeof v !== "number") return null;
  if (sections[i].sentence) return anomalySentence(sections[i].sentence, res[i].data.rows[0], res[i].reasons);
  if (first === "not_treated") { const r = F.reasons(p), top = r.list[0]; return top && r.total ? `“${top.label}” was the most common reason for ${F.K.none} in ${where}: ${n(top.count)} of ${n(r.total)} visits.` : null; }
  if (first === "households_missed" && !(F.partner && v < 10)) return `${n(v)} enrolled household${v === 1 ? " was" : "s were"} never visited in ${where}.`;
  if (first === "areas_flagged") return v ? `${n(v)} area${v === 1 ? " is" : "s are"} worth checking in ${where}.` : `No area stands out in ${where}.`;
  return null;
}

// ---- what a sent report said
/** The last time this report reached this person, or left them. */
async function sendings(id, who) {
  const [inbox, shares, plans] = await Promise.all([ask(who, "/inbox").catch(() => ({})), ask(who, "/shares?reportId=" + id).catch(() => ({})), ask(who, "/schedules?reportId=" + id).catch(() => ({}))]);
  const list = [
    ...(inbox.messages ?? []).filter((m) => m.report?.id === id && m.status === "sent" && !m.simulated).map((m) => ({ at: m.at, word: m.channel === "app" ? "shared" : "sent", text: m.text ?? "", figures: m.figures, mine: true, version: m.version ?? m.report.version })),
    ...(shares.shares ?? []).filter((s) => s.report?.id === id && !s.simulated).map((s) => ({ at: s.at, word: s.channel === "app" ? "shared" : "sent", text: "", figures: s.figures })),
    ...(plans.schedules ?? []).filter((s) => s.report?.id === id && !s.simulated && s.lastRun?.status === "sent").map((s) => ({ at: s.lastRun.finishedAt ?? s.lastRun.startedAt, word: "sent", text: "", figures: s.lastRun.figures })),
  ].filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at) || b.text.length - a.text.length);
  const last = list[0]; if (!last) return {};
  // The same sending is in both lists a moment apart; the message itself knows more.
  const near = list.filter((x) => x.word === last.word && Date.parse(last.at) - Date.parse(x.at) < 60e3);
  return { last: near.find((x) => x.figures) ?? near.find((x) => x.text) ?? last, mine: list.find((x) => x.mine) };
}
/** Then and now. The sharing service keeps the main figures with each sending, worked out by the same rules as this page. */
function compare(sent, c, F, p, sections) {
  if (!sent || !p.records) return { sent: null };
  const base = { at: sent.at, word: sent.word }, now = F.counted(p).share, old = sent.figures, from = old?.from ?? old?.range?.from, to = old?.to ?? old?.range?.to;
  if (F.data.about) return { sent: { ...base, kind: "unknown" } }; // several places picked by name: the kept figures are about all of the area around them
  const sameDates = from ? from.slice(0, 10) === F.data.from && to?.slice(0, 10) === F.data.upTo : !F.data.scoped; // figures that name no dates are about the whole campaign
  if (old && sameDates && typeof old.share === "number" && now !== null && old.campaign === c.name && old.area === p.path) {
    const first = F.partner ? "" : F.otherFirst(p, old.first?.area);
    return { sent: pct(old.share) === pct(now) && !first ? { ...base, kind: "same" } : { ...base, kind: "changed", now: pct(now), then: pct(old.share), first }, was: (path) => path === old.first?.area ? old.first.share : null };
  }
  // Older sendings have no figures of their own, but the message said one. It counts places with no target, so it only compares where there are none.
  const said = +(/^Target achievement: (\d+(?:\.\d+)?)%$/m.exec(sent.text)?.[1] ?? NaN);
  // And it must have been about this whole area and the whole campaign, as the report still is.
  const whole = sections.some((s) => s.query?.kind === "value" && s.query.measure === "target_achievement" && !s.query.time && (s.query.filters ?? []).every((f) => ["campaign", "state", "lga", "ward", "facility"].includes(f.dimension)));
  if (said && whole && !F.data.scoped && now !== null && !F.noTarget(p).length) { const x = pct(now), y = pct(said / 100); return { sent: x === y ? { ...base, kind: "same" } : { ...base, kind: "changed", now: x, then: y } }; }
  return { sent: { ...base, kind: "unknown" } };
}

// ---- which report is this?
const drafts = new Map(); // a draft handed over by the browser: kept an hour, in memory only, for the person who made it
const areaOf = (spec) => { const code = spec.filled?.area; if (code && code !== "*") return code.replaceAll("|", "/"); const at = (k) => (spec.filters ?? []).find((f) => f.dimension === k && f.op === "eq")?.value; const l = []; for (const k of ["state", "lga", "ward", "facility"]) { if (typeof at(k) !== "string") break; l.push(at(k)); } return l.join("/"); };
// One report, one period: the dates and filters that hold for the whole page. Dates are from and to, both included; a query's own `to` is the midnight after.
const DAYS = 864e5, iso = (t) => new Date(t).toISOString().slice(0, 10), timeOf = ({ from, to }) => ({ from: from + "T00:00:00Z", to: iso(Date.parse(to) + DAYS) + "T00:00:00Z" });
const periodsOf = (campaign) => (catalogue().periods ?? []).filter((p) => p.campaign === campaign).sort((a, b) => a.from < b.from ? -1 : 1);
const ruleOf = (s) => s.overRange ?? catalogue().measures.find((m) => m.key === s.query?.measure)?.overRange;
/** The dates a query asks for, or null when it names none. */
function datesOf(t, campaign) {
  if (!t) return null; const end = (x) => x.length === 10 ? x : iso(Date.parse(x) - 1);
  if (t.from && t.to) return { from: t.from.slice(0, 10), to: end(t.to) };
  const last = periodsOf(campaign).at(-1)?.to, m = /^(\d+)([hdw])$/.exec(t.last ?? ""); if (!last || !m) return null;
  return { from: iso(Date.parse(last) - (Math.max(1, Math.ceil(m[1] * { h: 1 / 24, d: 1, w: 7 }[m[2]])) - 1) * DAYS), to: last };
}
/** Some lists leave out places with a few records in a cycle, and their note says so. That is not what the report is about. */
const ranksOnly = (f) => /cycles_compared$/.test(f.dimension) && f.op === "neq" && [f.value].flat().join() === "Low activity in a cycle";
/** A part's own filters, in one form: "in" with one value is "eq", and the campaign is left out. */
const filtersOf = (s) => [...new Map((s.query?.filters ?? []).filter((f) => !["campaign", "country"].includes(f.dimension) && !ranksOnly(f)).map((f) => { const v = [f.value].flat(), op = (f.op ?? "eq") === "in" && v.length === 1 ? "eq" : f.op ?? "eq"; return { dimension: f.dimension, op, value: op === "eq" ? v[0] : f.value }; }).map((f) => [JSON.stringify(f), f])).values()];
const placesOf = (s) => filtersOf(s).filter((f) => PLACES.includes(f.dimension)).sort((a, b) => PLACES.indexOf(a.dimension) - PLACES.indexOf(b.dimension) || String(a.value).localeCompare(String(b.value)));
const most = (list) => { const v = new Map(); for (const x of list) { const k = JSON.stringify(x); v.set(k, (v.get(k) ?? 0) + 1); } return JSON.parse([...v].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "null"); };
/** What the report is about, read from its figures: its own dates or those of its first number, as in the messages; the places most of them ask for; and the filters all of them have.
    `scope` limits what is read, and is null for a whole campaign: { from, to, cycles, places }. `cycles` is there when the dates are exactly one or more whole cycles.
    `at` is one place, by its filters. `why` says a share of the target can't be worked out for this report. */
function aboutOf(given, sections, campaign) {
  const { range: _days, ...undated } = given, spec = given.audience === "partner" ? undated : given; // partners' figures have no days, whatever the report was saved with
  const mine = periodsOf(campaign), figures = sections.filter((s) => ["value", "breakdown", "series"].includes(s.query?.kind) && !s.data && s.show !== "text"), all = (filtersOf({ query: { filters: spec.filters } })).concat(figures.length ? filtersOf(figures[0]).filter((f) => figures.every((s) => filtersOf(s).some((x) => JSON.stringify(x) === JSON.stringify(f)))) : []);
  const other = [...new Map(all.filter((f) => !PLACES.includes(f.dimension)).map((f) => [JSON.stringify(f), f])).values()], cycle = other.find((f) => f.dimension === "cycle" && f.op === "eq"), named = cycle?.value ?? (spec.audience === "partner" ? null : aboutCycle({ sections: figures })), held = named && mine.find((p) => p.cycle === named);
  let dates = rangeOf({ range: spec.range, sections: figures }, mine.at(-1)?.to) ?? (held ? { from: held.from, to: held.to } : null);
  if (dates && mine.length && dates.from <= mine[0].from && dates.to >= mine.at(-1).to) dates = null;
  const places = (figures.length ? most(figures.map(placesOf)) : placesOf({ query: { filters: spec.filters } })) ?? [], several = places.filter((f) => f.op !== "eq"), rest = other.filter((f) => !(held && f === cycle));
  const touched = dates ? mine.filter((p) => p.from <= dates.to && p.to >= dates.from) : [], whole = touched.length > 0 && touched.every((p) => p.from >= dates.from && p.to <= dates.to);
  const hidden = !figures.length && (spec.sections ?? []).some((s) => ["value", "breakdown", "series"].includes(s.query?.kind));
  const why = hidden ? "Its figures are not open to your role." : dates && !touched.length ? "There were no campaign days in these dates." : rest.length || several.some((f) => f.op !== "in") ? `It is limited by ${[...rest, ...several.filter((f) => f.op !== "in")].map((f) => (words.values().next().value?.labels.get(f.dimension) ?? f.dimension).toLowerCase()).join(" and ")}, and targets are not set that way.` : undefined;
  return { why, dates, byCycle: !spec.range && !!held, at: several.length ? [] : places, scope: why ? null : dates || several.length ? { ...dates, ...(several.length ? { places } : {}), ...(whole ? { cycles: touched.map((p) => p.cycle) } : {}) } : null };
}
/** The path of one place, from its filters: a report made for a whole country may name only the ward. */
const pathFrom = (at, F) => { if (!at.length) return ""; const last = at.at(-1), l = F.places().filter((p) => p.level === last.dimension && p.name === last.value && at.every((f) => p.path.split("/")[PLACES.indexOf(f.dimension)] === f.value)); return l.length === 1 ? l[0].path : null; };
/** Each part with the report's dates, by the catalogue's rule for that figure. A part about something else says so in its title. */
function fit(sections, { dates, places, byCycle }, campaign, p, timed) {
  const mine = periodsOf(campaign), all = catalogue().periods ?? [], report = dates, area = JSON.stringify(places);
  return sections.map((s) => {
    if (!s.query?.kind || s.data || s.show === "text") return s; const pins = s.query.kind === "points", ownCycle = pins && (s.query.filters ?? []).some((f) => f.dimension === "cycle"); // a map has one pin for each place, so it is about one cycle
    const rule = pins ? "cycle" : ruleOf(s), sideBySide = byCycle && [s.query.dimension, s.query.by].includes("cycle"), query = report && timed && !s.query.time && !ownCycle && !sideBySide ? applyRange(s.query, rule, report, all, campaign) : s.query, has = (d) => (query.filters ?? []).find((f) => f.dimension === d && (f.op ?? "eq") === "eq")?.value, d = datesOf(query.time, campaign), says = [];
    // Some pins are coloured by the whole campaign; their cycle only picks one record for each place, so it is not said.
    const cycle = pins && /_campaign$/.test(query.color ?? "") ? undefined : has("cycle"), whole = mine.length ? { from: mine[0].from, to: mine.at(-1).to } : null, own = report ?? whole;
    if (d) { if (!own || d.from !== own.from || d.to !== own.to) says.push(rule === "to-end" ? "up to " + day(d.to) : d.from === d.to ? "on " + day(d.to) : span(d.from, d.to)); }
    else if (query.time) says.push("other dates");
    else if (cycle) { const c = mine.find((x) => x.cycle === cycle); if (!report || !c || c.from !== report.from || c.to !== report.to) says.push(c ? `${cycle}, ${span(c.from, c.to)}` : cycle); }
    else if (report) says.push("whole campaign");
    const at = placesOf(s), last = at.at(-1); if (JSON.stringify(at) !== area) says.push(last ? `${last.op === "eq" ? "" : last.op === "in" ? "" : "not "}${[last.value].flat().slice(0, 4).join(", ")}${[last.value].flat().length > 4 ? " and others" : ""} only` : "all of your area"); // the report's own places, unless this part is about others
    const extra = says.filter((x) => !String(s.title).toLowerCase().includes(x.toLowerCase()));
    return { ...s, query, title: extra.length ? `${s.title || "Part of this report"} (${extra.join("; ")})` : s.title };
  });
}
/** A partner version's title names no days, and no cycle its figures aren't about. */
const titleOf = (spec, campaign) => { if (spec.audience !== "partner") return spec.title; const m = periodsOf(campaign); return untimed(spec.title, spec, m.length ? span(m[0].from, m.at(-1).to) : "") || "Partner report"; };
async function find(id, r) {
  const all = await campaigns(r), c = all.find((x) => x.id === id);
  if (c) return { title: "End-of-campaign report", campaign: c, area: "", at: [], dates: null, scope: null, sections: [], notes: [], edit: "/?template=" + (r.me.role === "partner" ? "t_partner-summary" : "t_campaign-review") + `&campaign=${c.id}&dates=all` };
  let spec, scoped, edit, more = {}; const saved = /^(r_[\w-]{1,60}?)(?:@(\d{1,6}|now))?$/.exec(id);
  const campOf = (spec) => { const name = spec.campaign || (spec.filters ?? []).find((f) => f.dimension === "campaign")?.value, camp = all.find((x) => x.name === name); if (!camp) throw new Say(404, name ? "This campaign is not in the data" : "This report has no campaign yet", "Open it in the editor and choose a campaign."); return camp; };
  if (id.startsWith("d_")) { const d = drafts.get(id); if (!d || d.person !== r.me.id || Date.now() - d.at > 36e5) throw new Say(404, "This draft is no longer here", "Open it in the editor, then read it again."); spec = d.spec; edit = d.edit; scoped = await ask(r.who, "/scope", { spec }); }
  else if (saved) { const [, rid, wanted] = saved, [d, sent] = await Promise.all([ask(r.who, `/reports/${rid}?scoped=1`), sendings(rid, r.who)]); spec = d.report.spec; scoped = d.scoped; edit = "/?report=" + rid; more = { saved: rid, sent: sent.last, version: d.report.version, right: d.report.right };
    // A link that was sent keeps showing what was sent. Its owner made the change, so they see the report as it is.
    const now = d.report.version, own = d.report.right === "own", from = own ? sent.last : sent.mine, was = from ? from.version ?? await versionAt(rid, from.at, r) : null, show = wanted === "now" || (own && !wanted) ? now : wanted ? +wanted : was ?? now, older = was && was < now;
    if (show !== now) try { const o = await ask(r.who, `/reports/${rid}/versions/${show}`), s = await ask(r.who, "/scope", { spec: o.version.spec });
      const then = aboutOf(o.version.spec, s.spec.sections, campOf(o.version.spec).name).dates, next = aboutOf(spec, scoped.spec.sections, campOf(spec).name).dates, said = (x, c) => { const m = periodsOf(c), f = x?.from ? x : { from: m[0]?.from, to: m.at(-1)?.to }; return f.to ? shortSpan(f.from, f.to) : ""; };
      const a = said(then, o.version.spec.campaign), b = said(next, spec.campaign);
      more = { ...more, old: true, sent: sent.mine ?? sent.last, turned: { text: `Changed since ${show === was && !own ? "you were sent it" : "this version"}: now ${a !== b && b ? b : "a newer version, from " + moment(d.report.updatedAt)}.`, href: `/r/${rid}@now`, link: "Read the present version" } }; spec = o.version.spec; scoped = s;
    } catch (e) { if (wanted && e instanceof Say) throw e; console.error("read: sent version:", e.message); more.turned = { text: "This report changed after you were sent it, and we can't show the version you were sent. This is the present version." }; more.sent = null; }
    else if (older) more = { ...more, sent: null, turned: own ? { text: "You changed this report after it was sent. The people it went to still read the version they were sent.", href: `/r/${rid}@${was}`, link: "Read that version" } : { text: "This is the present version. It changed after you were sent it.", href: `/r/${rid}`, link: "Read the version you were sent" } };
  }
  else throw new Say(404, "There is no such report for you", "It may not exist, or your area had no part in it. Check the address, or open one of the completed campaigns.");
  const camp = campOf(spec); await labels(r); const about = aboutOf(spec, scoped.spec.sections, camp.name), figures = scoped.spec.sections.filter((s) => ["value", "breakdown", "series"].includes(s.query?.kind) && !s.data && s.show !== "text");
  // The way back to the dashboard is for whoever made the report there: Superset may well be closed to the others who read it.
  const d = spec.draft, made = d?.title && (id.startsWith("d_") || more.right === "own") && r.me.role !== "partner" ? { title: d.title, href: boardHref(d.url) } : null;
  return { title: (id.startsWith("d_") ? "Draft: " : "") + titleOf(spec, camp.name), campaign: camp, area: areaOf(spec), spec, ...about, places: most(figures.map(placesOf)) ?? [], sections: scoped.spec.sections.filter((s) => !onlyThere(s)).map(plain), notes: scoped.notes ?? [], scoped, edit, made, ...more };
}
/** The version that was the latest at that moment. */
async function versionAt(id, at, r) { const { versions = [] } = await ask(r.who, `/reports/${id}/versions`).catch(() => ({})); return versions.filter((v) => v.at <= at).map((v) => v.version).sort((a, b) => b - a)[0] ?? null; }

const within = (a, b) => b === "" || a === b || a.startsWith(b + "/");
const sends = new Map();
/** Is there anyone this person may send a report to? If the list can't be read the button stays: the Send window explains what is wrong. */
async function canSend(r) {
  if (!Object.entries(r.me.can ?? {}).some(([k, v]) => v && /^share(\.|$)/.test(k))) return false;
  const hit = sends.get(r.key.key + r.me.id); if (hit && Date.now() - hit.at < 60e3) return hit.v;
  const l = await ask(r.who, "/people?for=send&audience=internal").catch(() => null); if (!Array.isArray(l?.people)) return true;
  return store(sends, r.key.key + r.me.id, { at: Date.now(), v: l.people.length > 0 }).v;
}
async function readPage(id, rest, r, u) {
  const may = rest.length ? [] : filesFor(r), report = await find(id, r), also = report.spec || rest.length ? null : anomalies(report, r), scope = report.scope, source = report.why ? { refused: report.why } : await current(report.campaign, r, scope), base = `/r/${id}`;
  report.maySend = await canSend(r);
  if (source.refused) return bare(report, source.refused, rest, r, base, await may, u);
  const F = makeFacts(source.data, { partner: r.me.role === "partner", whole: !r.area });
  const mine = F.get(r.area);
  if (!mine) throw new Say(404, `${report.campaign.name} did not run in ${r.me.area.label}`, "There is nothing to show for your area.");
  // The place its figures are about. When that can't be told, or isn't theirs, no other place's result stands in for it.
  const about = source.data.about ? source.data.about.path : report.spec && report.at.length ? pathFrom(report.at, F) : report.area, root = about === null || !within(about, r.area) ? within(r.area, about ?? "-") ? mine : null : F.get(about);
  if (!root) return bare(report, F.partner ? "It is about places smaller than a district, and partner figures stop there." : "We can't tell which place it is about.", rest, r, base, await may, u);
  const order = u.searchParams.get("order") === "low" ? "low" : undefined;
  const find1 = u.searchParams.get("find")?.trim().toLowerCase();
  if (find1) { const l = F.places().filter((p) => within(p.path, root.path)), hit = l.find((p) => p.name.toLowerCase() === find1) ?? l.find((p) => p.name.toLowerCase().startsWith(find1)); if (!hit) throw new Say(404, "No place has that name here", "Go back and try the first letters. You can only open places in your own area."); return { go: hit === root ? base : placeHref(base, hit) }; }
  const p = rest.length ? F.get(rest.join("/")) : root;
  if (!p || !within(p.path, root.path)) throw new Say(404, "This place isn't open to you", F.partner ? "Partner reports stop at districts, inside the area you support." : "It is outside the area of this report, or outside yours.");
  const stale = source.stale ? moment(source.at) : "", link = p === root ? base : placeHref(base, p);
  const { sent, was } = compare(report.sent, report.campaign, F, root, report.sections);
  const asking = { name: p.name || "All areas", dates: span(F.data.from, F.data.upTo), questions: F.questions(p), changed: p === root && sent?.kind === "changed" && sent.now !== sent.then ? `The share of the target was ${sent.then} when this was sent. Today it is ${sent.now}. Answers use today's figures.` : "" };
  if (u.searchParams.has("drill")) return { json: await lookCloser({ F, p, root, report, scope, readAt: source.at, time: scope?.from ? timeOf(scope) : undefined, asked: u.searchParams.get("drill") || "places", questions: (q) => questions(q, LATER, r.key) }).catch((e) => { throw e instanceof NotThis ? new Say(e.status, "This can't be opened here", e.message) : e; }) };
  if (u.searchParams.has("ask")) return { json: askJson(report, r, p, root, asking, report.spec ? null : asSpec(report, F, p, F.partner, p === root ? await also : null)) };
  report.asks = asksOf(report, r, p === root ? base : placeHref(base, p), asking);
  if (p !== root) return { title: `${p.name}, ${report.title}`, stale, link, ask: askBox(report), body: closerMark(F, p, base) + placePage({ F, p, root, base, here: link, order, report, source, was, cover: await coverOf(F, p, report.campaign, r), parts: await partsFor(p, report, r, source, F.partner) }) };
  // Before the data left places with no target out of its own share, a file could say another number than this page. Then the button says so.
  report.files = await may; const all = root.outside === undefined && root.target && report.sections.some((s) => [s.query?.measure, ...(s.query?.measures ?? [])].includes(F.K.share)) ? root.treated / root.target : null;
  if (report.spec && all !== null && pct(all) !== pct(F.counted(root).share)) report.fileNote = `It also counts places with no target, so its share is ${pct(all)}.`;
  const paper = await laidOut(report, r); if (paper) return { title: paper.title, stale, link, ask: askBox(report), body: closerMark(F, p, base) + paperPage({ paper, report, F, p, base, here: link, order, notes: report.notes.slice(0, 3), sent, was, source, cover: await coverOf(F, p, report.campaign, r), maps: await mapsOf(report, r, root, source.data.upTo) }) };
  const { seen, res, w } = await partsOf(report, r, root, source.data.upTo);
  const notes = report.notes.slice(0, 3).concat(seen.filter((s) => !s.added).length < report.sections.length ? ["Some parts hold figures from outside your area, so they are left out."] : []);
  return { title: [F.answer(p), report.title].join(" "), stale, link, ask: askBox(report), body: closerMark(F, p, base) + reportPage({ F, p, base, here: link, order, report, lead: leadOf(seen, res, F, p), parts: partList(seen, res, { ...w, partner: F.partner }), also: (await also)?.card, cover: await coverOf(F, p, report.campaign, r), notes, source, sent, was }) };
}
/** Coverage of the whole target and coverage where the campaign has started, over the whole campaign and in the last cycle: only when some of it hasn't started.
    `word` goes beside the status, so a low share that comes from work not yet begun doesn't read as a judgement. */
async function coverOf(F, p, campaign, r) {
  const q = F.quiet(p), K = F.K; if (!q.length || !p.path && p.level !== "all" || !(await labels(r)).keys.has("coverage_where_started")) return null;
  const cycle = F.data.quiet.cycle, at = p.path.split("/").filter(Boolean).map((value, i) => ({ dimension: PLACES[i], op: "eq", value })), about = [{ dimension: "campaign", op: "eq", value: campaign.name }, ...at], one = (filters) => ({ kind: "value", measure: K.share, measures: ["coverage_where_started"], filters });
  try {
    const got = await questions({ ...(F.data.scoped ? {} : { all: one(about) }), c: one([...about, { dimension: "cycle", op: "eq", value: cycle }]) }, LATER, r.key), left = {};
    for (const y of q) { const s = placeState(y, F.data.upTo).state; left[s] = (left[s] ?? 0) + 1; }
    const two = (k) => { const x = must(got[k], "coverage").rows[0]; return { overall: x?.value, started: x?.values?.coverage_where_started }; };
    return whereStarted({ whole: got.all ? two("all") : null, last: two("c"), left, cycle });
  } catch (e) { console.error("read: coverage where started:", e.message); return null; }
}
/** The parts of a saved report, cut to one place in it. Words and brought figures are about the whole report, and a part about another place stays out. */
/** The parts of a saved report, cut to one place in it. Words and brought figures are about the whole report, and a part about another place stays out. */
async function partsFor(p, report, r, source, partner) {
  if (!report.spec) return [];
  const at = p.path.split("/").map((value, i) => ({ dimension: PLACES[i], op: "eq", value })), cut = [];
  for (const s of report.sections) {
    if (!s.query?.kind || s.data || s.show === "text") continue; const own = (s.query.filters ?? []).filter((f) => PLACES.includes(f.dimension));
    if (own.some((f) => { const v = at.find((x) => x.dimension === f.dimension)?.value, l = [f.value].flat(), op = f.op ?? "eq"; return v !== undefined && (op === "eq" || op === "in" ? !l.includes(v) : (op === "neq" || op === "not_in") && l.includes(v)); })) continue;
    const deeper = own.filter((f) => !at.some((x) => x.dimension === f.dimension)); cut.push({ ...s, query: { ...s.query, filters: [...(s.query.filters ?? []).filter((f) => !PLACES.includes(f.dimension)), ...at, ...deeper] } });
  }
  const { seen, res, w } = await partsOf({ ...report, sections: cut, places: at }, r, p, source.data.upTo); return partList(seen, res, { ...w, partner });
}
/** The Anomalies parts of the end-of-campaign report, as the catalogue has them. Partners have none. */
const anomalyParts = (type) => (catalogue().reports ?? []).find((x) => x.key === "campaign-review")?.sections.filter((s) => (s.sentence || s.opens) && s.query?.kind && (s.campaignTypes ?? [type]).includes(type)) ?? [];
async function anomalies(report, r) {
  if (r.me.role === "partner") return null; const at = r.area.split("/").filter(Boolean).map((value, i) => ({ dimension: PLACES[i], op: "eq", value })), about = { dimension: "campaign", op: "eq", value: report.campaign.name };
  const sections = anomalyParts(report.campaign.type).map((s) => ({ ...s, query: { ...s.query, filters: [...(s.query.filters ?? []), about, ...at] } }));
  try { const { seen, res, w } = await partsOf({ ...report, sections, places: at }, r, { path: r.area }); const i = seen.findIndex((s, k) => s.sentence && res[k]?.ok); return i < 0 ? null : { said: anomalySentence(seen[i].sentence, res[i].data.rows[0], res[i].reasons), card: anomalyCard(seen, res, w) }; } catch (e) { console.error("read: anomalies:", e.message); return null; }
}
/** A ready-made report about one place, reached from a row: it opens as a draft of this person's own. */
async function aboutOne(id, r, u) {
  const c = (await campaigns(r)).find((x) => x.id === u.searchParams.get("campaign")), t = (await ask(r.who, "/templates/" + id)).template?.spec, k = PLACES.find((x) => u.searchParams.get(x)), from = u.searchParams.get("from"), to = u.searchParams.get("to");
  if (!c || !t) throw new Say(404, "There is no such report", "Go back and try again.");
  let spec = { ...t, campaign: c.name, filled: null, title: `${t.title}: ${u.searchParams.get(k)}`, filters: [...(t.filters ?? []).filter((f) => !["campaign", ...PLACES].includes(f.dimension)), { dimension: "campaign", op: "eq", value: c.name }, { dimension: k, op: "eq", value: u.searchParams.get(k) }], sections: t.sections.filter((s) => (s.campaignTypes ?? [c.type]).includes(c.type)) };
  if (isRange({ from, to })) spec = withRange(spec, { from, to }, catalogue(), c.name);
  const shown = rangeOf(spec, null, periodsOf(c.name), c.name); // the editor opens on the same campaign, place and dates
  return keep(r, spec, "/?" + new URLSearchParams({ template: id, campaign: c.id, [k]: u.searchParams.get(k), ...(shown ?? { dates: "all" }) }));
}
/** The parts of a report as this person may see them, with their answers. */
/** A list of one place on one day asks for the day too. */
const withDay = (s) => !(s.query?.kind === "rows" && DAILY[s.query.entity]) ? s : { ...s, query: { ...s.query, columns: [...new Set([...(s.query.columns ?? []), "cycle", "campaign_day"])], limit: 1000 } };
/** Older reports asked for "area" when they meant a community; today that word is the ward, so a supervisor got one line: their own. A part that promises communities lists them, where the data and the reader's rights give that. */
async function byCommunity(sections, now, r) {
  const mine = sections.map((s) => s.query?.kind === "breakdown" && s.query.dimension === "area" && /^communities\b/i.test(s.title ?? "") ? { ...s, query: { ...s.query, dimension: "community" } } : null); if (!mine.some(Boolean)) return sections;
  const got = await results(mine.map((s) => s ?? {}), now, r); return sections.map((s, i) => mine[i] && got[i]?.ok && got[i].data.rows?.length ? mine[i] : s);
}
async function partsOf(report, r, p, upTo) {
  const now = new Date(Date.parse(periodsOf(report.campaign.name).at(-1)?.to ?? upTo) + DAYS).toISOString(), reach = { id: r.me.id, role: r.me.role, code: r.area.replaceAll("/", "|") || null };
  // Figures another tool brought were read with someone's own access. They show only to people whose area holds that person's.
  const w = await labels(r), open0 = report.sections.filter((s) => !s.data || mayRead(reach, r.list.find((x) => x.id === s.data.readBy), s.data.readBy, false));
  const whole = [{ dimension: "campaign", op: "eq", value: report.campaign.name }, ...(report.places ?? [])], single = async (measure) => { const a = (await questions({ a: { kind: "value", measure, filters: whole } }, now, r.key)).a; return a?.ok ? a.data.rows[0]?.value ?? 0 : null; };
  const seen0 = fit(await oneValue(open0, { has: w.keys, label: (k) => w.labels.get(k) ?? k, partner: r.me.role === "partner" || report.spec?.audience === "partner", ask: single }), { dates: report.dates, places: report.places ?? [], byCycle: report.byCycle }, report.campaign.name, p, w.keys.has("facility")).map(withDay), seen = await byCommunity(seen0, now, r), said = seen.filter((s) => s.sentence?.reasonQuery), got = await results([...seen, ...said.map((s) => ({ query: { ...s.sentence.reasonQuery, filters: [...(s.sentence.reasonQuery.filters ?? []), ...(s.query.filters ?? [])], ...(s.query.time ? { time: s.query.time } : {}) } }))], now, r);
  const res = seen.map((s, i) => s.sentence && got[i]?.ok ? { ...got[i], reasons: got[seen.length + said.indexOf(s)]?.data?.rows ?? [] } : got[i]);
  const good = r.me.role === "partner" ? [] : seen.map((s, i) => res[i]?.ok && !res[i].data?.rows?.length ? { i, ...rightly(s.query, (w.labels.get(s.query.dimension) ?? "place").toLowerCase()) } : null).filter((x) => x?.ask), full = good.length ? await results(good.map((x) => ({ query: x.ask })), now, r) : [];
  good.forEach((x, k) => { if (full[k]?.ok && some(full[k].data?.rows)) res[x.i] = { ...res[x.i], none: x.say }; });
  // A row can open a report about that one place, for the same dates.
  const open = (o, name) => `/r/t_${encodeURIComponent(o.report)}?${new URLSearchParams({ campaign: report.campaign.id, [o.filter]: name, ...(o.range && report.dates ? report.dates : {}) })}`;
  return { seen, res, w: { ...w, open, change: !report.saved || ["own", "edit"].includes(report.right) } };
}
/** The maps of a report, by the id of their part: the page draws them itself, from its own question. Partners have none. */
const mapsFrom = (seen, res) => new Map(seen.flatMap((s, i) => s.query?.kind === "points" && canDraw(s) && res[i]?.ok ? [[s.id, mapFigure(s, res[i].data.records ?? [])]] : []));
async function mapsOf(report, r, p, upTo) {
  const sections = r.me.role === "partner" ? [] : report.sections.filter((s) => s.query?.kind === "points"); if (!sections.length) return new Map();
  const { seen, res } = await partsOf({ ...report, sections }, r, p, upTo); return mapsFrom(seen, res);
}
/** A report whose main result can't be worked out for its own dates or filters: it says so, and shows its parts. Never another period's result. */
async function bare(report, why, rest, r, base, files, u) {
  if (rest.length) throw new Say(404, "There is no page for this place", why + " Go back to the report.");
  report.files = files; const paper = u.searchParams.has("ask") ? null : await laidOut(report, r);
  const { seen, res, w } = await partsOf(report, r, { path: r.area }), partner = r.me.role === "partner";
  const asking = { name: r.me.area.label, dates: report.dates ? span(report.dates.from, report.dates.to) : "", questions: ["What does this report show?", ...seen.filter((s) => s.query?.kind && s.title).slice(0, 2).map((s) => `Explain “${s.title}”`)] };
  if (u.searchParams.has("ask")) return { json: askJson(report, r, null, null, asking, report.spec) };
  report.asks = asksOf(report, r, base, asking);
  if (paper) return { title: paper.title, stale: "", link: base, ask: askBox(report), body: paperPage({ paper, report, base, here: base, notes: report.notes.slice(0, 3), maps: mapsFrom(seen, res) }) };
  return { title: report.title, stale: "", link: base, ask: askBox(report), body: unread({ report, why, area: r.me.area.label, parts: partList(seen, res, { ...w, partner }), first: firstFigure(seen, res, { ...w, partner }), partner, here: base }) };
}

/** Finished campaigns this person can see, with the result line. A campaign has finished when its real rounds are over; made-up ones don't count. */
async function completed(r, pictures = false) {
  const { campaigns: rounds = [], dataAsOf } = await ask(r.who, "/options"), out = [];
  for (const c of await campaigns(r)) {
    const real = (rounds.find((x) => x.id === c.name)?.cycles ?? []).filter((x) => !x.madeUp), end = real.map((x) => x.to).sort().at(-1); if (!end || end >= dataAsOf.slice(0, 10)) continue;
    const { data } = await current(c, r), F = makeFacts(data, { partner: r.me.role === "partner", whole: !r.area }), p = F.get(r.area); if (!p) continue;
    out.push({ id: c.id, name: c.name, type: F.K.type, start: day(real[0].from), end: day(end), dates: span(real[0].from, end), cycles: real.length, area: p.name, status: F.status(p), statusWord: STATUS[F.status(p)], line: [F.answer(p), F.trend(p)].filter(Boolean).join(" "), href: "/r/" + c.id, first: firstPlaces(F, p, "/r/" + c.id), ...allChecks(F, p), ...(pictures ? { picture: campaignPicture(F, p, "/r/" + c.id) } : {}) });
  }
  return out;
}

// ---- files: made by the sharing service while the person reads on; kept here for ten minutes, in memory, for that person only
const KINDS_OF_FILE = ["pdf", "docx", "xlsx"], jobs = new Map(), maySee = new Map();
async function filesFor(r) {
  const hit = maySee.get(r.me.id); if (hit && Date.now() - hit.at < 60e3) return hit.list;
  const o = r.me.can?.export === false ? {} : await ask(r.who, "/options").catch(() => ({})), list = o.exportReady === false ? [] : KINDS_OF_FILE.filter((f) => o.formats?.includes(f)); maySee.set(r.me.id, { at: Date.now(), list }); return list;
}
/** The end-of-campaign page as a report the file maker understands: the same questions, about the same places. */
function asSpec(report, F, p, partner, odd) {
  const one = (title, measure, measures) => ({ title, show: "kpi", query: { kind: "value", measure, ...(measures ? { measures } : {}) } }), K = F.K, smc = K === KINDS.SMC, share = K.share, w = { all: ["state", "state"], state: ["lga", "district"], lga: ["ward", "ward"], ward: ["facility", "health facility"] }[p.level], look = F.look(p);
  const words = look.top.map((x) => `${x.place.name}${x.place.records ? `, ${pct(F.counted(x.place).share)} of target, ${n(x.short)} ${K.still}` : ""}. ${x.found[0].plain ? "" : x.found.slice(0, 2).map((f) => (f.where ? f.where + ". " : "") + f.text).join(" ") + " "}To consider: ${x.found[0].step[0]} Who should check: ${x.found[0].step[1]}.`), none = F.noTarget(p);
  return { title: `End-of-campaign report, ${report.campaign.name}`, subtitle: [F.answer(p), F.trend(p)].filter(Boolean).join(" "), campaign: report.campaign.name, audience: partner ? "partner" : "internal", theme: "", filled: null,
    // Older data counts people reached where no target was set in its share. The page doesn't, so those places are left out here.
    filters: (p.outside === undefined ? none : []).map((f) => ({ dimension: "facility", op: "neq", value: f.name })),
    sections: [one(K.name, share), one(smc ? "Treated" : "Nets given out", K.done), ...(words.length ? [{ title: "Look here first", show: "text", text: [...words, look.rule].join("\n\n"), query: {} }] : []),
      ...K.cycles.map((c) => F.missing(p).includes(c) ? { title: K.name + ", cycle " + c, show: "text", text: F.noneIn(p, [c]).replace(/^n/, "N") + ". This is not 0%.", query: {} } : one(K.name + ", cycle " + c, "achievement_cycle_" + c)), ...(w ? [{ title: `Results by ${w[1]}`, show: "bar", query: { kind: "breakdown", dimension: w[0], measure: share, measures: [K.target, K.done], limit: 100, sort: "asc" } }] : []),
      ...(partner ? [] : anomalyParts(report.campaign.type)).flatMap((s) => !s.sentence ? [{ ...s, title: "Anomalies: where to look first" }] : odd?.said ? [{ title: "Anomalies", show: "text", text: [odd.said, s.note].join("\n\n"), query: {} }] : []), ...(smc ? [{ title: "Why people were not treated", show: "table", query: { kind: "value", measure: "not_treated", measures: Object.keys(REASONS) } }] : [])].map((s, i) => ({ note: "", text: "", ...s, id: "s" + (i + 1) })) };
}
async function startFile(id, r, format) {
  if (!KINDS_OF_FILE.includes(format)) throw new Say(422, "We can't make that kind of file", "Choose PDF, Word or Excel.");
  if (!(await filesFor(r)).includes(format)) throw new Say(403, "Your role can't download this kind of file", "Ask the person who sent the report.");
  for (const [k, j] of jobs) if (Date.now() - j.at > 6e5) jobs.delete(k);
  const mine = [...jobs.values()].filter((j) => j.person === r.me.id && !j.name && !j.error), again = mine.find((j) => j.report === id && j.format === format); if (again) return again;
  if (mine.length >= 3) throw new Say(429, "Three files are already being made", "Wait for one of them, then try again.");
  const report = await find(id, r), { data } = report.spec ? {} : await current(report.campaign, r), partner = r.me.role === "partner", F = data && makeFacts(data, { partner, whole: !r.area }), at = report.at.length ? report.at : (within(report.area, r.area) ? report.area : r.area).split("/").filter(Boolean).map((value, i) => ({ dimension: PLACES[i], op: "eq", value }));
  // A saved report goes by its own id, so the activity list names it. One about a smaller area than the reader's needs that area said, or its first line would cover all of theirs.
  const smaller = report.saved && at.map((f) => f.value).join("/") !== r.area, spec = !report.spec ? asSpec(report, F, F.get(r.area), partner, await anomalies(report, r)) : smaller || !report.saved || report.old ? { ...report.spec, filters: [...(report.spec.filters ?? []).filter((f) => !PLACES.includes(f.dimension)), ...at] } : null;
  const job = { id: randomBytes(12).toString("hex"), person: r.me.id, report: id, format, at: Date.now() }; jobs.set(job.id, job);
  job.done = (async () => {
    try {
      const a = await ours(SHARE + (spec ? "/export" : `/reports/${report.saved}/export`), { method: "POST", headers: { ...r.who, ...V1, "content-type": "application/json" }, body: JSON.stringify(spec ? { spec, format } : { format }), signal: AbortSignal.timeout(120e3) });
      if (!a.ok) { job.no = noFile(a.status, (await a.json().catch(() => ({}))).error?.message); job.error = job.no.text; return; }
      job.type = a.headers.get("content-type") ?? "application/octet-stream"; job.left = Number(a.headers.get("x-left-out")) || 0; job.bytes = Buffer.from(await a.arrayBuffer());
      job.name = (/filename="([^"]+)"/.exec(a.headers.get("content-disposition") ?? "")?.[1] ?? "report." + format).replace(/[^\w. -]/g, "");
    } catch (e) { job.error = e.name === "TimeoutError" ? "The file took too long to make. Your report is safe; try again in a minute." : "The file could not be made just now. Your report is safe; try again in a minute."; }
  })();
  return job;
}
const saveFile = (res, j) => { res.writeHead(200, { "content-type": j.type, "content-disposition": `attachment; filename="${j.name}"`, "content-length": j.bytes.length, "cache-control": "no-store", "x-content-type-options": "nosniff" }); res.end(j.bytes); };
const json = (req, res, status, v) => send(req, res, status, JSON.stringify(v), "application/json");
const size = (b) => b < 1e6 ? Math.max(1, Math.round(b / 1000)) + " KB" : (b / 1e6).toFixed(1) + " MB";

// ---- sending pages
/** Behind a public name the pages can have a path of their own, such as /totals (BASE_PATH). Inside, every address stays as it is; only what leaves gets the path. */
const BASE = process.env.BASE_PATH ?? "", under = (html) => inPage(html, BASE);
let style = { at: 0, text: "" };
/** Only the tokens the DIGIT look needs, put in the page itself. The three fonts come later and the page doesn't wait for them. */
function css() {
  const files = [path.join(shared, "tokens.css"), path.join(own, "../frame/frame.css"), path.join(own, "../frame/map.css"), path.join(own, "read.css"), path.join(own, "completed.css"), path.join(own, "page.js"), path.join(own, "drill-page.js")], at = Math.max(...files.map((f) => statSync(f).mtimeMs));
  if (style.at !== at) {
    const [tokens, bar, map, mine, part, ...js] = files.map((f) => readFileSync(f, "utf8"));
    const faces = (tokens.match(/@font-face\{[^}]*\}/g) ?? []).filter((f) => /roboto-(latin-(400|700)|condensed-latin-700)/.test(f)).map((f) => f.replace(/url\("fonts\//g, 'url("/shared/fonts/'));
    const root = /:root \{[\s\S]*?\n\}/.exec(tokens)?.[0] ?? "", digit = /\[data-theme="digit"\] \{[\s\S]*?\n\}\n@media[^\n]*/.exec(tokens)?.[0] ?? "", parts = tokens.slice(tokens.indexOf("/* ---- The few shared parts"));
    const small = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, "").replace(/;\s+/g, ";").replace(/: +/g, ":").replace(/ \{ ?/g, "{");
    style = { at, text: faces.join("") + small(root + digit + parts) + small(bar + map + mine + part), js: js.join("\n").replace(/^\s*\/\/.*$/gm, "").replace(/\n\s*/g, "\n") };
  }
  return style;
}
function send(req, res, status, body, type = "text/html; charset=utf-8", more = {}) {
  const b = Buffer.from(/^text\/html/.test(type) ? under(body) : body), br = b.length > 600 && /\bbr\b/.test(req.headers["accept-encoding"] ?? ""), gz = !br && b.length > 600 && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
  const out = br ? brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : gz ? gzipSync(b) : b;
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", vary: "accept-encoding, cookie", "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "content-length": out.length, ...(br ? { "content-encoding": "br" } : gz ? { "content-encoding": "gzip" } : {}), ...more });
  res.end(req.method === "HEAD" ? undefined : out);
}
function page(req, res, status, u, r, { title, body, stale, link, ask }) {
  const s = css(), nonce = randomBytes(12).toString("base64");
  send(req, res, status, frame({ title, body, css: s.text, js: s.js, nonce, me: r?.me, people: r?.list, here: link ?? u.pathname, at: /^\/r\/inbox(\/|$)/.test(u.pathname) ? "inbox" : "reports", stale, ask }), undefined, {
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}' 'self'; font-src 'self'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'`,
    ...(r?.cookie ? { "set-cookie": `cr_as=${r.cookie}; Path=/; Max-Age=31536000; SameSite=Lax` } : {}) });
}
const go = (res, to) => { res.writeHead(303, { location: BASE && to.startsWith("/") ? BASE + to : to, "cache-control": "no-store" }); res.end(); };
async function form(req) { let b = ""; for await (const c of req) { b += c; if (b.length > 3e6) throw new Say(413, "This draft is too big to read here", "Open it in the editor."); } return new URLSearchParams(b); }
function keep(r, spec, edit) { const id = "d_" + randomBytes(9).toString("hex"); drafts.set(id, { spec, edit, person: r.me.id, at: Date.now() }); while (drafts.size > 200) drafts.delete(drafts.keys().next().value); return "/r/" + id; }

async function draft(req, res, u, r, id) {
  if (id) { // one that Superset's "Make a report" button made
    if (!/^[\w.-]{1,120}$/.test(id)) throw new Say(404, "There is no such draft", "Open the dashboard and press “Make a report” again.");
    const ticket = /(?:^|;\s*)(hack_bridge=[^;\s]+)/.exec(req.headers.cookie ?? "")?.[1]; let d;
    try { const a = await ours(`${BRIDGE}/api/drafts/${id}`, { headers: { ...r.who, ...(ticket ? { cookie: ticket } : {}) }, signal: AbortSignal.timeout(30000) }); d = a.ok ? await a.json() : null; } catch { throw new Say(503, "The link to Superset isn't running just now", "Nothing is lost: try again in a moment."); }
    const m = d?.model ?? d; if (!Array.isArray(m?.sections)) throw new Say(404, "This draft can't be opened", "It was made by someone else, or it has expired. Open the dashboard and press “Make a report” again.");
    return go(res, keep(r, fromModel(m, r.me.id), "/#/reports?draft=" + id));
  }
  if (req.method === "POST") {
    if (!["same-origin", undefined].includes(req.headers["sec-fetch-site"])) throw new Say(403, "This draft can't be opened from here", "Open it in the editor.");
    let spec, from = "", mine = ""; try { const f = await form(req); from = f.get("from") ?? ""; mine = f.get("id_") ?? ""; spec = JSON.parse(f.get("spec")); } catch (e) { if (e instanceof Say) throw e; } if (!spec || !Array.isArray(spec.sections)) throw new Say(422, "This draft could not be read", "Open it in the editor.");
    // `from`: a ready-made report nobody has changed yet. "Edit" opens that report, not whatever draft this browser has.
    return go(res, keep(r, spec, /^t_[\w-]{1,80}$/.test(from) ? "/?" + new URLSearchParams({ template: from, campaign: slug(String(spec.campaign ?? "")) }) : "/#/edit" + (ID.test(mine) ? "/" + mine : "")));
  }
  // Signed in, the draft is on our server. Reading it changes nothing there.
  if (req.person) {
    const id = u.searchParams.get("id") ?? ""; let d; try { d = await draftOf(req.person, id); } catch { throw new Say(503, "We can't open your draft right now", "It is safe. Try again in a minute."); }
    if (Array.isArray(d?.spec?.sections)) return go(res, keep(r, d.spec, "/#/edit/" + d.id));
    return page(req, res, 200, u, r, { title: "Your draft", body: `<div class="rd-top"><h1>Your draft</h1><p>${id ? "This unfinished report isn't in your account. It was saved or thrown away, or it belongs to someone else." : "You have no unfinished report."} <a href="/#/reports">Go to your reports</a>.</p></div>` });
  }
  return page(req, res, 200, u, r, { title: "Your draft", body: `<div class="rd-top"><h1>Your draft</h1><form method="post" action="/r/draft" data-draft><input type="hidden" name="spec"><input type="hidden" name="id_"><p>Opening the draft in this browser…</p></form><p data-none hidden>There is no draft in this browser. <a href="/#/reports">Start one from a ready-made report</a>.</p></div>` });
}

/** The one thing the app's server calls: `rest` is the path after /r/. */
export async function read(req, res, rest, u) {
  let r = null; const quick = req.method === "POST" && req.headers.accept === "application/json";
  try {
    if (!["GET", "HEAD", "POST"].includes(req.method) || (req.method === "POST" && rest !== "draft" && !rest.startsWith("inbox/") && !u.searchParams.has("download"))) throw new Say(405, "This page can only be read", "Open it from its address.");
    if (rest === "completed.mjs" || rest === "completed.css") return send(req, res, 200, readFileSync(path.join(own, rest)), rest.endsWith("css") ? "text/css" : "text/javascript", { "cache-control": "no-cache" });
    if (rest === "inbox/unread") return await unreadCount(req, res, passOn(req), json);
    const place = u.searchParams.get("place"); let parts; try { parts = [...rest.split("/").map(decodeURIComponent), ...(place ?? "").split("/")].filter(Boolean); } catch { throw new Say(404, "There is no such report", "Check the address."); }
    const [id = "campaigns", ...more] = parts;
    const ready = /^t_[\w-]+$/.test(id); if (ready && !PLACES.some((k) => u.searchParams.get(k))) return go(res, "/?" + new URLSearchParams({ template: id, ...Object.fromEntries(["campaign", "from", "to", "dates"].filter((x) => u.searchParams.get(x)).map((x) => [x, u.searchParams.get(x)])) }));
    // A link in a message names the version that was sent: ?v=2. From here on it is part of the address, so it goes along to every place and file.
    const v = u.searchParams.get("v"); if (req.method === "GET" && /^r_[\w-]{1,60}$/.test(id) && /^\d{1,6}$/.test(v ?? "")) { const q = new URLSearchParams(u.searchParams); q.delete("v"); return go(res, `/r/${id}@${v}${rest.slice(id.length)}${q.size ? "?" + q : ""}`); }
    r = await reader(req, u); if (id === "inbox") return await inbox(req, res, more, u, r, { page, go, json, Say }); if (ready) return go(res, await aboutOne(id, r, u));
    if (id === "campaigns.json") return send(req, res, 200, JSON.stringify({ simulation: "Demo roles, made-up data.", area: r.me.area.label, campaigns: await completed(r) }), "application/json");
    if (id === "campaigns") return page(req, res, 200, u, r, { title: "Completed campaigns", body: campaignsPage(await completed(r, true), r.me.area.label) });
    if (id === "draft") return await draft(req, res, u, r, u.searchParams.get("from") ?? more[0]);
    if (id === "files") {
      const j = jobs.get(more[0]); if (!j || j.person !== r.me.id || Date.now() - j.at > 6e5) return json(req, res, 404, { error: "This file is no longer here. Make it again." });
      if (u.searchParams.has("save") && j.bytes) return saveFile(res, j);
      return json(req, res, 200, j.error ? { error: j.error } : j.name ? { name: j.name, size: size(j.bytes.length), left: j.left } : {});
    }
    if (req.method === "POST") {
      if (!["same-origin", undefined].includes(req.headers["sec-fetch-site"])) throw new Say(403, "This can't be done from here", "Open the report first.");
      const j = await startFile(id, r, (await form(req)).get("format")); if (quick) return json(req, res, 202, { job: j.id });
      await j.done; if (j.error) { const n = j.no ?? noFile(0, j.error); throw new Say(n.status, n.title, n.text); } return saveFile(res, j);
    }
    const out = await readPage(id, more, r, u);
    return out.json ? json(req, res, 200, out.json) : out.go ? go(res, out.go) : page(req, res, 200, u, r, out);
  } catch (e) { // every page error is one of our own sentences; the cause goes to the log
    if (!(e instanceof Say)) console.error("read:", e);
    const s = e instanceof Say ? e : new Say(500, "Something went wrong on our side", "Try again in a minute. Your reports are safe.");
    if (res.headersSent) return res.end();
    if (rest === "campaigns.json" || quick || rest.startsWith("files/") || u.searchParams.has("drill")) return send(req, res, s.status, JSON.stringify({ error: s.message }), "application/json");
    const back = s.status === 503 && req.method === "GET"; if (back) res.setHeader("refresh", "6"); // a service that is starting: the page asks again by itself
    page(req, res, s.status, u, r, { title: s.title, body: messagePage(s.title, s.message + (back ? " This page tries again by itself." : "")) });
  }
}

/** The same data and files under /read/, which the app's server also sends here. */
export const readApi = (req, res, rest, u) => /^(campaigns\.json|completed\.(mjs|css))$/.test(rest) ? read(req, res, rest, u) : send(req, res, 404, JSON.stringify({ error: "not found" }), "application/json");
