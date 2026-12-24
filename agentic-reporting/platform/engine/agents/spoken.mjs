// The report by call: what the district officer hears. Code counts and sorts what the log holds, the sentences stand in patterns.yaml under `spoken`.
// No model has a part in it. What a caller said, their name and their number never come in here: only the kind, the place, the time and whether it was confirmed. The time is checked, not spoken.
import { covers } from "./load.mjs";
import { languages, MAX_TEXT, spoken } from "./patterns.mjs";

export const KINDS = ["health", "shortage", "refusal", "data", "other"];     // in this order they are spoken
export const MAX_SECONDS = 20;
const WORDS_A_SECOND = 2.5;
const NEEDS = { opening: "area", opening_short: "area", callers_many: "count", calls_many: "count", calls_short_many: "count", number_of_places: "count", health_one: "places", health_many: "places", confirmed: "places,what", unconfirmed: "places,what",
  among: "count,places", ask_stock: "place", reply_yes: "place" };
const PLAIN = ["callers_one", "calls_short_one", "and", "shortage", "refusal", "data", "other", "more", "ask_nothing", "reply_no", "reply_understood", "reply_again", "reply_unclear", "reply_unclear_plain", "reply_silent", "reply_silent_plain", "reply_already", "reply_failed"];
const REPLIES = ["yes", "no", "understood", "again", "unclear", "silent", "already", "failed"];

/** Every sentence is there in English with exactly its own placeholders, or the engine doesn't start. */
export function checkSpoken(all) {
  const marks = (t) => [...new Set([...t.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))].sort().join(), problems = [], known = [...Object.keys(NEEDS), ...PLAIN];
  for (const id of known) {
    if (typeof all?.[id]?.en !== "string") { problems.push(`${id} is missing in English`); continue; }
    for (const [l, t] of Object.entries(all[id])) if (!Object.hasOwn(languages, l) || marks(String(t)) !== (NEEDS[id] ?? "")) problems.push(`${id} in ${l}: unknown language or other placeholders`);
  }
  for (const id of Object.keys(all ?? {})) if (!known.includes(id)) problems.push(`${id} is unknown`);
  if (problems.length) throw new Error(`The spoken sentences in patterns.yaml can't be used:\n- ${problems.join("\n- ")}`);
}
checkSpoken(spoken);
/** Only English is there today. true once every sentence stands there in every language. */
const translated = Object.values(spoken).every((s) => Object.keys(languages).every((l) => Object.hasOwn(s, l)));
const say = (id, values = {}) => spoken[id].en.replace(/\{([^{}]*)\}/g, (_, k) => values[k]);
const done = (text) => ({ text, seconds: secondsOf(text), language: "en", translated });
/** An estimate at the pace of a calm voice, 150 words a minute. */
export const secondsOf = (text) => Math.ceil(text.split(/\s+/).filter(Boolean).length / WORDS_A_SECOND);

const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const number = (n) => NUMBERS[n] ?? String(n), first = (t) => t[0].toUpperCase() + t.slice(1);
/** The name as it is spoken: the last part of the path. Anything but a plain name stops here. */
function nameOf(place) {
  const name = String(place ?? "").split("/").at(-1);
  if (!/^\p{L}[\p{L}\p{M}\p{N} '’-]{0,59}$/u.test(name)) throw new Error("A place in the report has no name that can be spoken.");
  return name;
}
function placesText(names, most) {
  if (names.length > 1 && most === 0) return say("number_of_places", { count: number(names.length) });
  const some = names.slice(0, Math.max(most, 1)), list = some.length > 1 ? `${some.slice(0, -1).join(", ")}${say("and")}${some.at(-1)}` : some[0];
  return names.length > some.length ? say("among", { count: number(names.length), places: list }) : list;
}
const time = (v, what) => { const ms = typeof v === "string" ? Date.parse(v) : NaN; if (!Number.isFinite(ms)) throw new Error(`The report needs a time: ${what}.`); return ms; };

/** reports: [{ kind, place, at, confirmed, caller }], all inside `area`; anything else in them is ignored. step: null or { action: "stock.request", place }.
 *  -> { text, report, question, seconds, language, translated }. Whatever doesn't fit into 20 seconds is named as "more on your page", never left out silently. */
export function spokenReport({ area, reports, step = null, now }) {
  if (!Array.isArray(reports) || !reports.length) throw new Error("Without a report there is no call.");
  const end = time(now, "now"), times = reports.map((r) => time(r.at, "at"));
  for (const [i, r] of reports.entries()) {
    if (!KINDS.includes(r.kind)) throw new Error("A report has an unknown kind.");
    if (!covers(area, r.place)) throw new Error("A report lies outside the area of the person who is called.");
    if (typeof r.confirmed !== "boolean") throw new Error("A report doesn't say whether the caller confirmed it.");
    if (times[i] > end) throw new Error("A report lies in the future.");
  }
  if (step && !(step.action === "stock.request" && reports.some((r) => r.kind === "shortage" && r.place === step.place))) throw new Error("The step doesn't belong to a shortage in this report.");
  // One place is named once for each kind; as soon as one caller confirmed it, it is confirmed. The place of the step comes first, so it is always named.
  const groups = KINDS.flatMap((kind) => [true, false].map((confirmed) => {
    const of = reports.filter((r) => r.kind === kind), sure = new Set(of.filter((r) => r.confirmed || kind === "health").map((r) => r.place));
    const places = [...new Set(of.map((r) => r.place))].filter((p) => sure.has(p) === confirmed).sort((a, b) => (b === step?.place) - (a === step?.place));
    return { kind, confirmed, places, calls: of.filter((r) => places.includes(r.place)).length, asked: kind === "shortage" && places.includes(step?.place) };
  })).filter((g) => g.places.length).sort((a, b) => (b.kind === "health") - (a.kind === "health") || b.asked - a.asked);
  const callers = new Set(reports.map((r) => r.caller).filter(Boolean)), n = reports.length;
  const each = callers.size === n && reports.every((r) => r.caller);
  const count = n === 1 ? say("callers_one") : say(each ? "callers_many" : "calls_many", { count: first(number(n)) });
  const sentence = (g, most) => { const places = placesText(g.places.map(nameOf), most) + (g.kind === "health" && most && g.places.length > most ? "," : ""); return g.kind === "health" ? say(g.calls > 1 ? "health_many" : "health_one", { places }) : say(g.confirmed ? "confirmed" : "unconfirmed", { places, what: say(g.kind) }); };
  const question = step ? say("ask_stock", { place: nameOf(step.place) }) : say("ask_nothing");
  const brief = say(n === 1 ? "calls_short_one" : "calls_short_many", { count: first(number(n)) });
  const build = (opening, most, keep) => [say(opening, { area: nameOf(area) }), most ? count : brief, ...groups.slice(0, keep).map((g) => sentence(g, most)), ...(keep < groups.length ? [say("more")] : [])].join(" ");
  // Shorter step by step. Health and the reason for the question always stay.
  const least = Math.max(1, groups.filter((g) => g.kind === "health" || g.asked).length), ways = [["opening", 3, groups.length], ["opening_short", 3, groups.length]];
  for (let keep = groups.length; keep >= least; keep--) ways.push(["opening_short", 2, keep], ["opening_short", 1, keep], ["opening_short", 0, keep]);
  const texts = ways.map((w) => build(...w)), report = texts.find((t) => secondsOf(`${t} ${question}`) <= MAX_SECONDS && `${t} ${question}`.length <= MAX_TEXT) ?? texts.at(-1);
  return { ...done(`${report} ${question}`), report, question };
}

/** What is said after the answer. `yes` only once the answer is stored; `again` comes before the same text. step: as for the report. */
export function spokenReply(which, { step = null } = {}) {
  if (!REPLIES.includes(which)) throw new Error("There is no such reply.");
  if (!step && ["yes", "no", "failed"].includes(which)) throw new Error("Without a proposed step there is no yes and no no.");
  const id = `reply_${which}${!step && ["unclear", "silent"].includes(which) ? "_plain" : ""}`;
  return done(say(id, step ? { place: nameOf(step.place) } : {}));
}
/** Sentences that never change, so the page can make them as sound beforehand: { again, unclear, unclear_plain, silent, silent_plain }. `_plain`: when nothing was proposed. */
export const FIXED = Object.fromEntries(["again", "unclear", "unclear_plain", "silent", "silent_plain"].map((k) => [k, say(`reply_${k}`)]));
