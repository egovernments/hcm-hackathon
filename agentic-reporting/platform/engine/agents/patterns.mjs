// Messages from fixed sentence patterns. The model gives an id; the words come from patterns.yaml, the values from the facts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { PERCENT, percent, percentValue } from "../../../app/catalogue/figures.mjs";

const GIVEN = new Set(["count", "list"]);      // values the gate passes in; never from a model
const BELOW = new Set(["below:reported", "below:of"]);      // how many of the places directly below have the fact
const PLACEHOLDER = /\{([^{}]*)\}/g, LOCALES = { en: "en-GB", fr: "fr-FR", hi: "hi-IN" }, NUMBERS = { en: "en-US", fr: "fr-FR", hi: "hi-IN" };
export const TIME_ZONE = "Africa/Lagos", MAX_TEXT = 480;      // the longest text the gate takes

export const { languages, units, matters, joined, patterns, spoken } = check(parse(readFileSync(join(import.meta.dirname, "patterns.yaml"), "utf8")));
const byId = new Map(patterns.map((p) => [p.id, p]));

/** Every pattern in every language with the same placeholders, or the engine doesn't start. */
export function check(data) {
  const problems = [], langs = Object.keys(data?.languages ?? {}), ids = new Set();
  const marks = (t) => [...t.matchAll(PLACEHOLDER)].map((m) => m[1]).sort().join();
  if (!langs.includes("en")) problems.push("English is missing");
  for (const l of langs) if (!LOCALES[l] || typeof data.languages[l].native_read !== "boolean") problems.push(`language "${l}" is unknown or doesn't say whether a native speaker has read it`);
  for (const p of [{ id: "joined", ...data?.joined }, ...(data?.patterns ?? [])]) {
    if (!p.id || ids.has(p.id)) problems.push(`"${p.id}" is missing or stands there twice`);
    ids.add(p.id);
    if (p.below_says && p.unknown?.length !== 1) problems.push(`${p.id}: "below_says" needs exactly one unknown fact`);
    for (const part of ["says", ...(p.asks ? ["asks"] : []), ...(p.below_says ? ["below_says"] : [])]) for (const l of langs) {
      const t = p[part]?.[l];
      if (typeof t !== "string" || !t.trim()) problems.push(`${p.id}: "${part}" is missing in ${l}`);
      else if (marks(t) !== marks(p[part].en ?? "")) problems.push(`${p.id}: "${part}" in ${l} has other placeholders than the English`);
      else if ([...t.matchAll(PLACEHOLDER)].some((m) => !(GIVEN.has(m[1]) ? p.kinds?.length === 0 : (part === "below_says" && BELOW.has(m[1])) || /^(place|(fact|time):[a-z_.]+)$/.test(m[1])))) problems.push(`${p.id}: unknown placeholder, or one that only the gate may fill`);
    }
  }
  for (const [id, m] of Object.entries(data?.matters ?? {})) for (const l of langs) if (typeof m?.[l] !== "string" || !m[l].trim()) problems.push(`matter ${id} is missing in ${l}`);
  if (!(data?.patterns ?? []).some((p) => p.fallback?.includes("any"))) problems.push(`no pattern is the fixed message for "any"`);
  if (problems.length) throw new Error(`patterns.yaml can't be used:\n- ${problems.join("\n- ")}`);
  return data;
}

const instant = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v) ? Date.parse(v.replace(" ", "T").replace(/(:\d\d)$/, "$1Z")) : NaN;
/** "13 July 2026, 17:00", or null when it isn't a point in time. */
export function timeText(v, { language = "en", timeZone = TIME_ZONE } = {}) {
  const ms = instant(v);
  if (!Number.isFinite(ms)) return null;
  const day = new Intl.DateTimeFormat(LOCALES[language], { timeZone, day: "numeric", month: "long", year: "numeric" }).format(ms);
  return `${day}, ${new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(ms)}`;
}
/** When a fact was recorded. A fact that is itself a time is that time. */
export const timeOf = (f) => (Number.isFinite(instant(f?.value)) ? f.value : f?.as_of);

function amount(f, language) {
  if (typeof f?.value !== "number" || !Number.isFinite(f.value)) return null;
  // The catalogue's rule for shares takes 0.95, a fact holds 95. French writes the same value with its own comma and space.
  if (f.unit === "percent") return language === "fr" ? `${percentValue(f.value / 100).toLocaleString(NUMBERS.fr, { minimumFractionDigits: PERCENT.decimals })} %` : percent(f.value / 100);
  const v = Math.round(f.value * 10) / 10, n = v.toLocaleString(NUMBERS[language]);
  const unit = units[f.unit]?.[language];
  return unit ? `${n} ${unit[v === 1 ? 0 : 1]}` : null;
}
const value = (mark, { place, facts, language, timeZone, below, values = {} }) => {
  if (BELOW.has(mark)) return below ? below[mark.slice(6)].toLocaleString(NUMBERS[language]) : null;
  if (mark === "count") return Number.isInteger(values.count) && values.count >= 0 ? values.count.toLocaleString(NUMBERS[language]) : null;
  if (mark === "list") return typeof values.list === "string" && values.list.trim() ? values.list : null;
  if (mark === "place") return place.split("/").at(-1);
  const [what, name] = [mark.slice(0, 4), mark.slice(5)], f = Object.hasOwn(facts, name) ? facts[name] : null;
  return !f || f.value === null || f.value === undefined ? null : what === "fact" ? amount(f, language) : timeText(timeOf(f), { language, timeZone });
};
/** What a pattern says: other words when only the place itself has no figure. Whoever may not see the places below gets a fact without `below` (gate/facts.mjs), and so the ordinary words. */
const belowOf = (p, x) => { const b = p.below_says && x.facts[p.unknown[0]]?.below; return b?.reported > 0 ? b : null; };
function says(p, x) { const below = belowOf(p, x); return below ? fill(p.below_says, { ...x, below }) : fill(p.says, x); }
const partsOf = (p) => [p.says, p.asks].filter(Boolean);
export const factsIn = (id) => [...new Set(partsOf(byId.get(id)).flatMap((t) => [...t.en.matchAll(PLACEHOLDER)].map((m) => m[1])).filter((m) => m !== "place" && !GIVEN.has(m)).map((m) => m.slice(5)))];

/** The unknown fact whose count of places below stands in this pattern's words: the gate and the coordinator need it to say the same again. */
export const belowFact = (id, facts) => (belowOf(byId.get(id) ?? {}, { facts }) ? [...byId.get(id).unknown] : []);

/** The patterns that this agent can use for this now: what they name is known, and what they call not known isn't. */
export const fitting = ({ kind, use, place, facts }) => patterns.filter((p) => p.kinds.includes(kind) && p.use.includes(use) && marksKnown(p, { place, facts, language: "en" }));
const known = (f) => (f?.value ?? null) !== null;
const marksKnown = (p, x) => (p.unknown ?? []).every((f) => Object.hasOwn(x.facts, f) && !known(x.facts[f])) && !(p.not_with ?? []).some((f) => Object.hasOwn(x.facts, f) && known(x.facts[f])) && partsOf(p).every((t) => [...t.en.matchAll(PLACEHOLDER)].every((m) => value(m[1], x) !== null));

function fill(text, x) {
  return text[x.language].replace(PLACEHOLDER, (_, mark) => {
    const v = value(mark, x);
    if (v === null) throw new Error(`"${mark}" is not known, so this pattern can't be used.`);
    return v;
  });
}
/** facts as { name: fact } or as a list of { fact: name, … }. An unknown language is English. */
const given = ({ place, facts = {}, language, timeZone = TIME_ZONE, values }) => ({ place, timeZone, values, language: Object.hasOwn(languages, language ?? "") ? language : "en", facts: Array.isArray(facts) ? Object.fromEntries(facts.map((f) => [f.fact, f])) : facts });

/** What was found, without asking for anything. */
export function finding({ pattern, ...x }) { return says(byId.get(pattern), given(x)); }

/** The finished message in the recipient's language -> { text, language, native_read }. `parts`: the coordinator's, a list of pattern ids. */
export function render({ pattern, parts, ...rest }) {
  const x = given(rest), done = (text) => ({ text, language: x.language, native_read: languages[x.language].native_read });
  if (pattern !== "joined") {
    if (!byId.has(pattern)) throw new Error(`There is no pattern "${String(pattern).slice(0, 60)}".`);
    const p = byId.get(pattern); return done([says(p, x), ...(p.asks ? [fill(p.asks, x)] : [])].join(" "));
  }
  const ends = [fill(joined.says, x), fill(joined.asks, x)], said = [...new Set(parts.map((id) => says(byId.get(id), x)))];
  // Whole findings only. Each of them stands in the log in any case.
  while (said.length > 1 && [ends[0], ...said, ends[1]].join(" ").length > MAX_TEXT) said.pop();
  return done([ends[0], ...said, ends[1]].join(" "));
}
/** What a message was about, in a few words, for the gate's {list}. An unknown language is English. */
export function matter(id, language) {
  if (!Object.hasOwn(matters, id)) throw new Error(`There is no matter "${String(id).slice(0, 60)}".`);
  return matters[id][Object.hasOwn(languages, language ?? "") ? language : "en"];
}
export const fixedFor = (type) => (patterns.find((p) => p.fallback?.includes(type)) ?? patterns.find((p) => p.fallback?.includes("any"))).id;
