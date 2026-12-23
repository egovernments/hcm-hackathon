// The main figures of a campaign for one place, worked out by the same rules as the report page (ui/app/src/read/facts.mjs), so a
// message and the page it opens can't disagree. Read once a minute at most; the date they were read goes with them.
import { KINDS, REASONS, makeFacts, n, pct } from "../../ui/app/src/read/facts.mjs";
import { whereStarted } from "../../ui/app/src/read/started.mjs";
import { STATES, placeState } from "../../app/catalogue/place-state.mjs";
import * as P from "./policy.mjs";
import { rangeText } from "./ranges.mjs";

const LATER = "2100-01-01T00:00:00Z", LEVELS = ["state", "lga", "ward", "facility"], KEEP = 60000;
const NOTES = ["issue_finding", "issue_finding_own"]; // with and without the whole campaign's average; a data release may have either or both
const need = (r, what) => { if (!r?.ok) throw new Error(`${what}: ${r?.error ?? "no answer"}`); if (r.data.truncated) throw new Error(`${what}: the answer was cut short`); return r.data; };
/** What a type of campaign counts. As on the report page, an unknown type is never guessed: bed nets or vaccinations aren't malaria medicine. */
const kindOf = (type) => { if (!Object.hasOwn(KINDS, type ?? "")) throw new Error(`don't know how to count a campaign of type ${type}`); return KINDS[type]; };
/** The measure that holds the target of this type of campaign, or null when we don't know the type. */
export const targetOf = (type) => Object.hasOwn(KINDS, type ?? "") ? KINDS[type].target : null;
const pathOf = (code) => code === "*" ? "" : code.replaceAll("|", "/");

/** Every place's counts and the issue log, in the shape makeFacts wants. Refuses to answer if the sums don't match the service's own total. */
export async function readCampaign(ask, { id, type }) {
  const K = kindOf(type), filters = [{ dimension: "campaign", op: "eq", value: id }];
  const wanted = [...new Set([K.target, K.done, "records", ...K.cycles.flatMap((c) => [`target_cycle_${c}`, `treated_cycle_${c}`]), ...Object.keys(REASONS), "died"])], groups = [];
  for (let i = 0; i < wanted.length; i += 5) groups.push(wanted.slice(i, i + 5));
  // Which communities sent nothing in the last cycle, and why, as the report page asks it. When this is refused, only that is missing. The date of a login is never asked for.
  const cycle = K.cycles.length ? `Cycle ${K.cycles.at(-1)}` : null, r = await ask({
    ...(cycle && { quiet: { kind: "rows", entity: "sync_cycles", columns: ["facility", "place_state", "place_start_date", "place_start_moved_to", "place_logins_known"], limit: 1000, filters: [...filters, { dimension: "cycle", op: "eq", value: cycle }, { dimension: "place_state", op: "neq", value: STATES.data }] } }),
    where: { kind: "rows", entity: "facility_cycles", columns: LEVELS, limit: 1000, filters },
    ...Object.fromEntries(NOTES.map((k) => [k, { kind: "rows", entity: "issues", columns: [...LEVELS, "cycle", "issue_theme", "issue_place", k, "issue_next_step"], limit: 1000, filters }])),
    found: { kind: "rows", entity: "issues", columns: [...LEVELS, "cycle", "issue_theme", "issue_place", "issue_next_step"], limit: 1000, filters },
    days: { kind: "series", measure: "records", grain: "day", filters }, total: { kind: "value", measure: K.target, measures: [K.done, "records"], filters },
    ...Object.fromEntries(groups.map((g, i) => [`m${i}`, { kind: "breakdown", dimension: "facility", measure: g[0], ...(g.length > 1 && { measures: g.slice(1) }), limit: 500, filters }])),
  }, LATER);
  const where = new Map(), values = new Map(), places = new Map(), rename = (k) => k === K.target ? "target" : k === K.done ? "treated" : k, names = wanted.map(rename);
  for (const x of need(r.where, "places").records) { const w = LEVELS.map((l) => x[l]), was = where.get(x.facility); if (was && was.join() !== w.join()) throw new Error(`two facilities share the name ${x.facility}`); where.set(x.facility, w); values.set(x.facility, {}); }
  groups.forEach((g, i) => { for (const row of need(r[`m${i}`], "counts").rows) { const v = values.get(row.group); if (!v) throw new Error(`no place for ${row.group}`); g.forEach((k, j) => { v[rename(k)] = (j ? row.values?.[k] : row.value) ?? 0; }); } });
  for (const [f, trail] of where) trail.forEach((name, depth) => {
    const path = trail.slice(0, depth + 1).join("/");
    if (!places.has(path)) places.set(path, { name, level: LEVELS[depth], path, parent: trail.slice(0, depth).join("/"), ...Object.fromEntries(names.map((c) => [c, 0])) });
    for (const c of names) places.get(path)[c] += values.get(f)[c] ?? 0;
  });
  const all = [...places.values()].sort((a, b) => a.path < b.path ? -1 : 1), total = need(r.total, "total").rows[0], sum = (k) => all.reduce((a, p) => a + (p.level === "state" ? p[k] : 0), 0);
  for (const [k, v] of [["target", total.value], ["treated", total.values[K.done]], ["records", total.values.records]]) if (Math.abs(sum(k) - (v ?? 0)) > .5) throw new Error(`${k}: our sum is ${sum(k)}, the data service says ${v}`);
  const notes = Object.fromEntries(NOTES.filter((k) => r[k]?.ok || !["UNKNOWN_DIMENSION", "NOT_PERMITTED"].includes(r[k]?.code)).map((k) => [k, need(r[k], "issues").records.map((x) => ({ ...x, issue_finding: x[k], issue_finding_own: x[k] })).sort((a, b) => a.cycle.localeCompare(b.cycle))]));
  if (!Object.keys(notes).length) notes.none = need(r.found, "issues").records.sort((a, b) => a.cycle.localeCompare(b.cycle)); // what was found and where, without the log's own words
  return { campaign: id, type, upTo: need(r.days, "days").rows.map((x) => String(x.group).slice(0, 10)).sort().at(-1) ?? null, places: all, notes, ...(r.quiet?.ok && !r.quiet.data.truncated && r.quiet.data.records && { quiet: { cycle, of: r.quiet.data.records.filter((x) => where.has(x.facility)).map((x) => ({ path: where.get(x.facility).join("/"), records: 0, startDate: x.place_start_date, movedTo: x.place_start_moved_to, firstLogin: x.place_state === STATES.silent ? "2000-01-01" : null, loginsKnown: x.place_logins_known === "Yes" })) } }) };
}

/** The same for a partner, whose totals go no deeper than a district and leave small counts out. Not every one of them has to be there. */
async function readForPartner(ask, { id, type }) {
  const K = kindOf(type), filters = [{ dimension: "campaign", op: "eq", value: id }], rest = [...Object.keys(REASONS), "died"], groups = [[K.target, K.done, "records"]];
  for (let i = 0; i < rest.length; i += 5) groups.push(rest.slice(i, i + 5));
  const by = (g, by) => ({ kind: "breakdown", dimension: "lga", by, measure: g[0], ...(g.length > 1 && { measures: g.slice(1) }), limit: 500, filters });
  const r = await ask({ ...Object.fromEntries(groups.map((g, i) => [`m${i}`, by(g, "state")])), ...(K.cycles.length && { cycles: by([K.target, K.done], "cycle") }), total: { kind: "value", measure: K.target, measures: [K.done], filters } }, LATER);
  const places = new Map(), at = (state, name) => `${state}/${name}`, zero = Object.fromEntries(["target", "treated", "records", ...rest, ...K.cycles.flatMap((c) => [`target_cycle_${c}`, `treated_cycle_${c}`])].map((k) => [k, 0]));
  const states = new Map(), unknown = new Set(), get = (x, k, first) => (first ? x.value : x.values?.[k]) ?? null;
  for (const x of need(r.m0, "counts").rows) {
    if (x.value === null || x.values[K.done] === null) for (const path of [at(x.series, x.group), x.series, "", "*"]) unknown.add(path); // kept back: nothing is said about this place, nor about any total it is part of
    if (states.has(x.group)) throw new Error(`two districts share the name ${x.group}`); states.set(x.group, x.series);
    if (!places.has(x.series)) places.set(x.series, { name: x.series, level: "state", path: x.series, parent: "", ...zero });
    places.set(at(x.series, x.group), { name: x.group, level: "lga", path: at(x.series, x.group), parent: x.series, ...zero, target: x.value ?? 0, treated: x.values[K.done] ?? 0, records: x.values.records ?? 0 });
  }
  const mine = (x) => places.get(at(states.get(x.group), x.group));
  groups.slice(1).forEach((g, i) => { for (const x of r[`m${i + 1}`]?.ok ? r[`m${i + 1}`].data.rows : []) g.forEach((k, j) => { mine(x)[k] = get(x, k, !j) ?? 1; }); }); // left out means small, and the page's rules hide a small one
  for (const x of r.cycles ? need(r.cycles, "cycles").rows : []) { const c = K.cycles.find((n) => `Cycle ${n}` === x.series), p = mine(x); if (c) { p[`target_cycle_${c}`] = x.value ?? 0; p[`treated_cycle_${c}`] = x.values[K.done] ?? 0; } }
  for (const p of places.values()) if (p.level === "lga") for (const k of Object.keys(zero)) places.get(p.parent)[k] += p[k];
  const all = [...places.values()].sort((a, b) => a.path < b.path ? -1 : 1), t = need(r.total, "total").rows[0];
  for (const [k, v] of [["target", t.value], ["treated", t.values[K.done]]]) if (v !== null && !unknown.size && Math.abs(all.reduce((a, p) => a + (p.level === "state" ? p[k] : 0), 0) - v) > .5) throw new Error(`${k}: our sum isn't the data service's ${v}`);
  return { campaign: id, type, upTo: null, places: all, unknown, notes: { none: [] } };
}

export const nameOf = (code) => code === "*" ? "all areas" : code.split("|").at(-1);
/** "Dovavimi and Kelodor", "A, B and 3 more" */
export const namesOf = (codes) => { const l = codes.map(nameOf); return l.length < 2 ? l.join("") : l.length < 5 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : `${l.slice(0, 3).join(", ")} and ${l.length - 3} more`; };
/** Filters for one area, or for several of the same level. */
const areaOf = (reach, among) => among ? [{ dimension: LEVELS[among[0].split("|").length - 1], op: "in", value: among.map(nameOf) }] : reach === "*" ? [] : reach.split("|").map((value, i) => ({ dimension: LEVELS[i], op: "eq", value }));
const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10), before = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
/** "2026-08-31T18:00", as the data has it (UTC), on the clock of the campaign's own time zone. A day without a time stays that day. */
export const onTheClock = (t, zone) => !t || t.length <= 10 ? t : new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: zone ?? "Africa/Lagos" }).format(new Date(`${t.slice(0, 16)}Z`)).replace(" ", "T");
/** "31 August 2026, 5 to 6 pm": the hour of the last visit, in the same words as in the files (`words` in export's model.py). The data gives whole hours, so a single clock time would claim too much. */
export const niceTime = (t) => { if (!t) return null; const day = rangeText({ from: t.slice(0, 10), to: t.slice(0, 10) }); if (t.length <= 10) return day; const h = +t.slice(11, 13), n = (h + 1) % 24, half = (x) => x < 12 ? "am" : "pm", hour = (x) => x % 12 || 12; return `${day}, ${hour(h)}${half(h) === half(n) ? "" : ` ${half(h)}`} to ${hour(n)} ${half(n)}`; };
/** "No records yet for 23 July 2026 from Belepim; last data 22 July 2026, 6 to 7 pm." */
export const noRecords = (name, range, lastAt) => `No records yet${range ? ` for ${rangeText(range)}` : ""} from ${name}; ${lastAt ? `last data ${niceTime(lastAt)}` : "nothing has come in before either"}.`;

export function makeReading({ lens, clock = () => new Date(), log = console.log, applyRange }) {
  const held = new Map();
  /** { data, readAt }, or null when it can't be read: a message then does without, and says nothing untrue. */
  async function campaign(c, who, partner = who.role === "partner") {
    const key = JSON.stringify([partner, c.id, who.id, who.role, who.area, who.campaigns ?? null]), h = held.get(key); // each person's own answers
    if (h && Date.now() - h.t < KEEP) return h.wait;
    const wait = Promise.resolve().then(() => (partner && P.headersFor(who) ? readForPartner : readCampaign)(lens.as(who, { partner }).ask, c)).then((data) => ({ data, readAt: clock().toISOString() })).catch((e) => { log(`main figures of ${c.id}: ${e.message}`); held.delete(key); return null; });
    held.set(key, { t: Date.now(), wait }); if (held.size > 200) held.delete(held.keys().next().value); return wait;
  }
  /** "93% where the campaign has started", when that explains the main figure: { email, sms }, in the page's words and by its rule, or null. */
  async function startedPart(reader, camp, area, F, p) {
    const q = F.quiet(p), cycle = F.data.quiet?.cycle; if (F.partner || !q.length || !cycle) return null;
    const one = (more) => ({ kind: "value", measure: F.K.share, measures: ["coverage_where_started"], filters: [{ dimension: "campaign", op: "eq", value: camp.id }, ...more, ...areaOf(area)] });
    try {
      const r = await lens.as(reader).ask({ whole: one([]), last: one([{ dimension: "cycle", op: "eq", value: cycle }]) }), left = {}; if (!r.whole?.ok || !r.last?.ok) return null;
      const two = (x) => ({ overall: x.data.rows[0]?.value ?? null, started: x.data.rows[0]?.values?.coverage_where_started ?? null });
      for (const x of q) { const s = placeState(x, F.data.upTo).state; left[s] = (left[s] ?? 0) + 1; } // every state: an empty second figure means "not started" or "no records", and these tell which
      const said = whereStarted({ whole: two(r.whole), last: two(r.last), left, cycle }); return said?.email ? { email: said.email, sms: said.sms } : null;
    } catch (e) { log(`where the campaign has started: ${e.message}`); return null; }
  }
  /**
   * What the report page would say to this person about this area: { answer, look, figures }, or null.
   * `first` is the measure of the report's first single number: some reports answer their own question instead of the target one.
   */
  async function about(reader, camp, area, first, partner = reader.role === "partner") {
    if (!camp || area === undefined || P.howFor(reader) === null || !P.hasData(reader) || !P.worksOn(reader, camp.id) || !P.reaches(reader, area)) return null;
    const got = await campaign(camp, reader, partner); if (!got) return null;
    const note = NOTES.find((k) => got.data.notes[k] && P.mayRead({ ...reader, signedIn: reader.signedIn || k !== "issue_finding" }, k)), F = makeFacts({ ...got.data, issues: got.data.notes[note] ?? Object.values(got.data.notes)[0] }, { partner }), p = F.get(pathOf(area)); if (!p || got.data.unknown?.has(p.path)) return null;
    const c = F.counted(p), where = p.level === "all" ? "the whole campaign" : p.name, small = P.smallestCount(reader.tenant);
    let started = await startedPart(reader, camp, area, F, p), answer = [F.answer(p), started?.email, F.trend(p)].filter(Boolean).join(" "), main = "target";
    if (first === "not_treated") { const r = F.reasons(p), top = r.list[0]; if (top && r.total) { answer = `“${top.label}” was the most common reason for ${F.K.none} in ${where}: ${n(top.count)} of ${n(r.total)} visits.`; main = first; started = null; } }
    let top = null, look;
    if (partner) { // no list of problems: only districts under the line
      top = F.kids(p).filter((k) => F.status(k) === "LOW").sort((a, b) => F.counted(b).short - F.counted(a).short)[0] ?? null;
      look = top ? `Look first at ${top.name}: ${pct(F.counted(top).share)} of its target.` : p.records && c.share !== null && F.kids(p).length ? "No district is under 70% of its target." : "";
    } else {
      const x = F.look(p).top[0] ?? (F.kids(p).length ? null : { place: p, found: F.found(p) }), f = x && (x.found.find((y) => !y.where) ?? x.found[0]);
      top = x?.place ?? null;
      // The policy says who may read the log's own words, and in which version. Without any, or when the note is empty, it is what was found, and where.
      const words = !f ? "" : note && !/: \.$/.test(f.text) ? ` ${f.where ? `${f.where}: ${f.text[0].toLowerCase()}${f.text.slice(1)}` : f.text}` : P.mayRead(reader, "issue_theme") ? ` ${f.where ? `${f.where}: ${f.theme.toLowerCase()}` : f.theme}.` : "", s = x && F.counted(x.place).share;
      look = !p.records ? "" : !f ? "No place stands out." : x.place !== p && !x.place.records ? `Look first at ${x.place.name}: no records yet.` : x.place === p ? `To check:${words || ` ${f.theme.toLowerCase()}.`}` : `Look first at ${x.place.name}: ${s === null ? "no target was set" : `${pct(s)} of its target`}.${words}`;
    }
    const safe = (v) => partner && v > 0 && v < small ? null : v, t = top && F.counted(top);
    return { answer, look, main, ...(started && { started }), figures: { campaign: camp.id, area: p.path, asOf: got.data.upTo, readAt: got.readAt, share: c.share, done: safe(c.done), target: safe(c.target), first: top && top !== p ? { area: top.path, share: t.share } : null } };
  }
  /**
   * The same for a report about certain dates: only what was reached and aimed for in them, by the catalogue's own rule for the target.
   * The issue log and the cycles aren't about these dates, so nothing from them is said. Null when these dates can't be read.
   */
  async function dated(reader, camp, area, range, among = null, partner = reader.role === "partner") {
    if (!camp || area === undefined || P.howFor(reader) === null || !P.hasData(reader) || !P.worksOn(reader, camp.id) || !(among ?? [area]).every((a) => P.reaches(reader, a))) return null;
    if (!targetOf(camp.type)) { log(`figures of ${camp.id}: unknown type ${camp.type}`); return null; }
    const cat = lens.catalogue(), K = kindOf(camp.type), parts = area === "*" ? [] : area.split("|"), deeper = among ? LEVELS[among[0].split("|").length - 1] : [...LEVELS][parts.length];
    const rule = cat.measures.find((m) => m.key === K.share)?.overRange ?? "dates", beyond = (await lens.as(reader, { partner }).meta()).measures.has(K.outside) ? K.outside : null, base = { measure: K.target, measures: [K.done, "records", ...(beyond ? [beyond] : [])], filters: [{ dimension: "campaign", op: "eq", value: camp.id }, ...areaOf(area, among)] }; // what was given where no target was set stays out of the share, as on the page
    const at = (q) => range ? applyRange(q, rule, range, cat.periods ?? [], camp.id) : q, split = deeper && !(partner && !among && parts.length > 1);
    try {
      if (range && rule !== "none" && !at({ kind: "value", ...base }).time) return null;
      const r = await lens.as(reader, { partner }).ask({ all: at({ kind: "value", ...base }), ...(split && { kids: at({ kind: "breakdown", dimension: deeper, ...base, limit: 500 }) }) });
      const lacks = (x) => partner && [x.value, x.values?.[K.done], ...(beyond ? [x.values?.[beyond]] : [])].includes(null); if (lacks(r.all?.data?.rows?.[0] ?? {})) return null; // kept back, so there is nothing to say
      const read = (x) => ({ target: x.value ?? 0, given: x.values?.[K.done] ?? 0, done: (x.values?.[K.done] ?? 0) - (x.values?.[beyond] ?? 0), records: x.values?.records ?? 0 }), all = read(need(r.all, "dates").rows[0] ?? {}), name = among ? namesOf(among) : parts.at(-1) ?? "The campaign", small = P.smallestCount(reader.tenant);
      const when = !range ? "" : rule === "to-end" ? `by ${rangeText({ from: range.to, to: range.to })}` : range.from === range.to ? `on ${rangeText(range)}` : `from ${rangeText(range)}`, safe = (v) => partner && v > 0 && v < small ? null : v;
      if (!all.records || (partner && (all.given < small || !all.target))) return null; // the caller says that nothing came in
      if (!all.target) return { answer: `No target set for ${among || parts.length ? name : "this campaign"}${range ? ` ${when}` : ""}: ${n(all.given)} ${K.unit} given, and we can't say if that is enough.`, look: "", figures: { campaign: camp.id, area: among ? "" : parts.join("/"), ...(among && { areas: among.map((a) => a.replaceAll("|", "/")) }), from: range?.from ?? null, to: range?.to ?? null, asOf: null, readAt: clock().toISOString(), share: null, done: all.done, target: null, first: null } };
      const share = all.done / all.target, kids = split ? need(r.kids, "places").rows.filter((x) => x.group && x.group !== "(none)" && !lacks(x)).map((x) => ({ name: x.group, ...read(x) })) : [], open = kids.filter((k) => k.target && k.done / k.target < .95 && !(partner && (k.done < small || k.done / k.target >= .7))).sort((a, b) => Boolean(a.records) - Boolean(b.records) || (b.target - b.done) - (a.target - a.done)), top = open[0]; // places without records first, then the most still to reach, as on the page
      const look = top && !top.records && !partner ? `Look first at ${top.name}: no records yet${range ? " for these dates" : ""}.` : top ? `Look first at ${top.name}: ${pct(top.done / top.target)} of its target${range ? " in these dates" : ""}, ${n(top.target - top.done)} still to reach.` : kids.length > 1 && !partner ? `No place stands out${range ? " in these dates" : ""}.` : "";
      return { answer: `${name} reached ${pct(share)} of ${among ? "their" : "its"} target${range ? ` ${when}` : ""}: ${n(all.done)} of ${n(all.target)}.`, look, figures: { campaign: camp.id, area: among ? "" : parts.join("/"), ...(among && { areas: among.map((a) => a.replaceAll("|", "/")) }), from: range?.from ?? null, to: range?.to ?? null, asOf: null, readAt: clock().toISOString(), share, done: safe(all.done), target: safe(all.target), first: top ? { area: among ? among.find((a) => nameOf(a) === top.name)?.replaceAll("|", "/") : [...parts, top.name].join("/"), share: top.records ? top.done / top.target : null } : null } };
    } catch (e) { log(`figures for ${range ? `${range.from} to ${range.to}` : "several places"}: ${e.message}`); return null; }
  }
  const seenLately = new Map();
  /**
   * What has come in for one area, or several: { ever, target, records, lastAt, last, early }. `records` and `last` are about the chosen dates.
   * `early` says that part of them is still missing: the last planned day, or most of the facilities that reported the day before.
   * Null when this person can't be told by day (a partner), or it can't be read.
   */
  async function arrived(who, area, camp, { among = null, range = null, only, today } = {}) {
    const key = JSON.stringify([who.id, who.role, who.area, P.howFor(who), area, camp?.id, among, range, only]), h = seenLately.get(key); if (h && Date.now() - h.t < KEEP) return h.wait;
    const wait = look(); seenLately.set(key, { t: Date.now(), wait }); wait.catch(() => seenLately.delete(key)); if (seenLately.size > 300) seenLately.delete(seenLately.keys().next().value); return wait;
    async function look() {
      const target = camp ? targetOf(camp.type) : null, ask = lens.as(who).ask, filters = [...(camp ? [{ dimension: "campaign", op: "eq", value: camp.id }] : only ? [{ dimension: "campaign", op: "in", value: only }] : []), ...areaOf(area, among)], day = (d, to = d) => ({ from: `${d}T00:00:00Z`, to: `${next(to)}T00:00:00Z` });
      const r = await ask({ whole: { kind: "value", measure: "records", ...(target && { measures: [target] }), filters }, came: { kind: "series", measure: "records", grain: "day", filters }, ...(target && { planned: { kind: "series", measure: target, grain: "day", filters } }) }, LATER);
      if (!r.whole?.ok || !r.came?.ok) return null;
      const byDay = (x) => (x?.ok ? x.data.rows : []).filter((y) => y.value > 0).map((y) => ({ day: String(y.group).slice(0, 10), n: y.value })).sort((a, b) => a.day < b.day ? -1 : 1), inside = (d) => !range || (d >= range.from && d <= range.to);
      const w = r.whole.data.rows[0] ?? {}, came = byDay(r.came), mine = came.filter((x) => inside(x.day)), newest = came.at(-1)?.day ?? null, last = mine.at(-1)?.day ?? null, due = byDay(r.planned).filter((x) => inside(x.day) && x.day <= (today ?? "9999")).at(-1)?.day ?? null;
      const eve = last && came.some((x) => x.day === before(last)) ? before(last) : null, places = (d) => ({ kind: "breakdown", dimension: "facility", measure: "records", limit: 500, filters, time: day(d) });
      const m = newest ? await ask({ hours: { kind: "series", measure: "tasks", grain: "hour", filters, time: day(newest) }, ...(eve && { here: places(last), eve: places(eve) }) }, LATER) : {};
      const count = (x) => x?.ok ? x.data.rows.filter((y) => y.value > 0).length : null, here = count(m.here), had = count(m.eve), hour = m.hours?.ok ? m.hours.data.rows.filter((x) => x.value > 0).map((x) => String(x.group)).sort().at(-1) : null;
      const early = !last ? null : due && due > last ? { missing: { from: next(last), to: due } } : here !== null && had !== null && here * 2 < had ? { day: last, here, had } : null;
      return { ever: w.value ?? 0, target: target ? w.values?.[target] ?? 0 : null, records: mine.reduce((a, x) => a + x.n, 0), newest, lastAt: hour ? hour.slice(0, 16) : newest, last, early };
    }
  }
  /** The first line when only part of the data is in. A partner reads no counts of places. */
  const earlyLine = (e, partner) => !e ? "" : e.missing ? `Not all data is in: nothing yet for ${rangeText(e.missing)}.` : partner ? `Not all data is in yet for ${niceTime(e.day)}.` : `Not all data is in: ${e.here} health ${e.here === 1 ? "facility has" : "facilities have"} reported for ${niceTime(e.day)}, ${e.had} did the day before.`;
  return { about, dated, arrived, earlyLine, forget: () => { held.clear(); seenLately.clear(); } };
}
