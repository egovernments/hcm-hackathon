// Rewritten texts in a saved report: the sentences a person put in place of ours (`said`), live figures inside texts, and who changed what.
// `spec.wording` is this service's own note, { place: { by, area, at, was } }: account ids only, never taken from a browser, and for people who may
// change the report only. Reports without any of this come back as the very same object, so nothing about them changes.
import { SETTINGS } from "./config.mjs";
import * as P from "./policy.mjs";
import { holdsFigure, line, onDates, refsIn, seesLess, textsOf, tidy, typedNumbers, wrong } from "./said.mjs";

const { Refusal } = P;
const refuse = (message, at) => { throw new Refusal(422, "TEXT", message, { at }); };
const called = (spec, at) => { const id = at.replace(/\.[a-z]+$/, ""), s = (spec.sections ?? []).find((x) => x.id === id); return at.includes(".") && s ? `“${String(s.title ?? "").slice(0, 80)}”` : "The report"; };
const uses = (spec) => spec.wording !== undefined || textsOf(spec).some(([, o, f]) => (f === "said" ? o.said !== undefined : refsIn(o[f]).length));

/** Names of places learned from what the data service has shown anybody. Used to keep a sentence about one place from readers elsewhere. */
const places = new Set(), MOST = 500; let sure = false;
/** all: this person sees every area. Only then, and with no level cut off at 500 names, is a name we don't know surely no place. */
export function learnPlaces(list, all = false) {
  const n = new Map(); for (const a of list ?? []) { n.set(a.level, (n.get(a.level) ?? 0) + 1); for (const x of [a.name, ...String(a.code ?? "").split("|")]) if (x && x !== "*" && x.length > 2) places.add(x.toLowerCase()); }
  if (all) sure = n.size > 0 && [...n.values()].every((x) => x < MOST);
}
const STARTS = /^(?:The|This|That|These|Those|There|A|An|In|On|At|By|For|From|With|All|Most|Many|Some|Few|Each|Every|No|Not|Now|So|We|Our|It|They|Teams?|Visits|Children|Households|Coverage|Stock|Good|Please|Look|More|Less|Here|Still|Only)\b/;
/** While the list may be incomplete, any name counts as a place: a capital inside the sentence, or a first word that isn't a common one. */
const mayName = (t) => String(t).replace(/\{\{[^{}]*\}\}/g, "x").split(/(?<=[.!?:])\s+/).some((x) => /\S\s+["'“‘(]?\p{Lu}\p{Ll}/u.test(x) || (/^["'“‘(]?\p{Lu}\p{Ll}/u.test(x) && !STARTS.test(x)));
const namesPlace = (t) => { const s = String(t).replace(/\{\{[^{}]*\}\}/g, " ").toLowerCase(); for (const n of places) { const i = s.indexOf(n); if (i >= 0 && !/[\p{L}\p{N}]/u.test(s[i - 1] ?? "") && !/[\p{L}\p{N}]/u.test(s[i + n.length] ?? "")) return true; } return false; };
/** Words that fit only the area of whoever wrote them. */
export const onlyThere = (t) => holdsFigure(t) || namesPlace(t) || (!sure && mayName(t));

/** An older wording that stays with the area it was written for: one with a typed figure; of a sentence of ours, also one that names a place. */
const kept = (place, t) => (place.endsWith("said") ? onlyThere(t) : holdsFigure(t));

/** Checks the shape. Called for every report that is saved, or shown without being saved. */
export function checkWording(spec, live = SETTINGS.liveTexts) {
  delete spec.wording;
  if (!live && textsOf(spec).some(([, o, f]) => (f === "said" ? o.said : refsIn(o[f]).length))) refuse("Sentences with live figures can't be rewritten yet. Titles, notes and paragraphs can.", "said");
  const ids = new Set((spec.sections ?? []).map((s) => s.id));
  for (const [at, o, f] of textsOf(spec)) {
    if (f === "said") {
      if (o.said === undefined || o.said === null || o.said === "") { delete o.said; continue; }
      if (typeof o.said !== "string") refuse(`${called(spec, at)}: a sentence must be text.`, at);
      o.said = tidy(o.said, "said"); const why = wrong(o.said, "said"); if (why) refuse(`${called(spec, at)}: ${why}`, at); if (!o.said) delete o.said;
    }
    const refs = refsIn(o[f]); if (!refs.length) continue;
    if (f === "title" || f === "subtitle") refuse(`${called(spec, at)}: titles take no figures. They are also used in file names and email subjects.`, at);
    if (refs.some((r) => r.part !== "*" && !ids.has(r.part))) refuse(`${called(spec, at)}: a text uses a figure from a part that is no longer in the report. Change that text, or bring the part back.`, at);
  }
  return spec;
}

/** Before typed numbers reach somebody who sees less than their writer: did the writer say yes to these very words (`ok`)? Partners have a stricter rule of their own. */
export function mustHaveAsked(me, readers, spec, { ok, ...what } = {}, on = SETTINGS.askTyped) {
  if (!on || !readers.some((r) => r && r.id !== me.id && r.role !== "partner" && !r.outside && seesLess(me.area, r.area))) return;
  const yes = new Set((Array.isArray(ok) ? ok : []).filter((t) => typeof t === "string").map(line)), texts = typedNumbers(spec, { ours: P.isOurs, ...what }).filter((x) => !yes.has(line(x.text)));
  if (texts.length) throw new Refusal(422, "TYPED_NUMBERS", "Somebody who gets this may see only part of your area, and your words hold a number you typed. Figures are cut to each reader's area; your words are not. Say yes to these words, or take the number out.", { texts, confirm: "typedOk" });
}

/** Notes who changed which text. `before` is the version this one replaces; without one, only rewritten sentences count as changed. */
export function stamp(p, spec, before, at, { template = false } = {}) {
  if (template) { for (const [place, o, f] of textsOf(spec)) if (f === "said" && o.said && onlyThere(o.said)) refuse(`${called(spec, place)}: a template is for any area and any dates, so this sentence can't hold a typed number or the name of a place. Use the live figures.`, place); return spec; }
  const had = before?.wording ?? {}, old = new Map(before ? textsOf(before).map(([k, o, f]) => [k, o[f] ?? ""]) : []), known = new Set((before?.sections ?? []).map((s) => s.id)), out = {};
  for (const [k, o, f] of textsOf(spec)) {
    const id = k.includes(".") ? k.slice(0, k.lastIndexOf(".")) : null;
    // A sentence kept from this person because it is about another area: they never saw it, so its absence is no change.
    if (f === "said" && !o.said && old.get(k) && had[k] && had[k].area !== p.area && (had[k].there || onlyThere(old.get(k)))) o.said = old.get(k);
    const now = o[f] ?? "", was = old.get(k) ?? "";
    if (before && (!id || known.has(id)) ? onDates(now) === onDates(was) : f !== "said" || !now) { if (had[k]) out[k] = had[k]; continue; }
    const original = had[k]?.was ?? was; if (now !== original) out[k] = { by: p.id, area: p.area, at, was: original, ...(f === "said" && now && onlyThere(now) && { there: true }) };
  }
  if (Object.keys(out).length) spec.wording = out;
  return spec;
}

/** The report as this person may read it: without the notes unless they may change it, and without sentences that hold only elsewhere. */
export function forReader(spec, area, { edits = false } = {}) {
  if (!uses(spec)) return spec;
  const { wording = {}, ...rest } = spec, away = (k, o) => o.said && (wording[k] ? wording[k].area !== area && (wording[k].there || onlyThere(o.said)) : onlyThere(o.said)), out = { ...rest };
  if (away("said", out)) delete out.said;
  out.sections = (spec.sections ?? []).map((s) => { if (!away(`${s.id}.said`, s)) return s; const { said: _, ...x } = s; return x; });
  // Somebody who may change it from another area doesn't get an old wording about this one.
  if (edits && Object.keys(wording).length) out.wording = Object.fromEntries(Object.entries(wording).map(([k, { was, ...x }]) => [k, x.area !== area && kept(k, was) ? x : { ...x, was }]));
  return out;
}

export const ELSEWHERE = "An earlier wording, written for another area.";
/** An older version for somebody from another area: a wording with a typed figure that has been changed since is left out, as `was` is above, and it says so. */
export function olderFor(old, latest, area) {
  const now = new Map(textsOf(latest).map(([k, o, f]) => [k, o[f] ?? ""])), left = [];
  const keep = (k, o, f) => { const t = o[f], by = old.wording?.[k] ?? latest.wording?.[k]; if (f === "said" || !t || !by || by.area === area || onDates(t) === onDates(now.get(k)) || !kept(k, t)) return o; left.push(k); return { ...o, [f]: ELSEWHERE }; };
  let out = old; for (const f of ["title", "subtitle"]) out = keep(f, out, f);
  const sections = (old.sections ?? []).map((s) => ["title", "note", "text"].reduce((x, f) => keep(`${s.id}.${f}`, x, f), s)); return { spec: left.length ? { ...out, sections } : old, left };
}

/** These texts as the report has them now; a part it no longer has gets a plain heading and no words. */
export function keepNow(spec, latest, places) {
  const now = new Map(textsOf(latest).map(([k, o, f]) => [k, o[f]]));
  for (const [k, o, f] of textsOf(spec)) if (places.includes(k)) o[f] = now.get(k) ?? (f === "title" ? "Part" : ""); return spec;
}

/** The last step before the export service: nothing internal goes along, and no text asks for a part this reader doesn't get. */
export function forFiles(spec, area, partner) {
  if (!uses(spec)) return spec;
  const s = forReader(spec, area), ids = new Set(s.sections.map((x) => x.id)), lost = (t) => refsIn(t).some((r) => r.part !== "*" && !ids.has(r.part));
  const clean = (o) => { const x = { ...o }; if (x.said !== undefined && (partner || lost(x.said))) delete x.said;
    for (const f of ["note", "text"]) if (refsIn(x[f]).length) x[f] = partner ? "" : x[f].split("\n").map((l) => (l.match(/.+?(?:[.!?](?=\s|$)|$)\s*/g) ?? [""]).filter((y) => !lost(y)).join("").trimEnd()).join("\n").trim(); return x; };
  return { ...clean(s), sections: s.sections.map(clean) };
}
/** Is there anything the page or the email has to ask the export service for? */
export const reworded = (spec) => uses({ ...spec, wording: undefined });
/** For the history of one report: who and when, with names, and what it said before. */
export const changes = (spec, who) => Object.entries(spec.wording ?? {}).map(([at, x]) => ({ at, by: who(x.by), when: x.at, ...(x.was !== undefined && { was: x.was }) }));
