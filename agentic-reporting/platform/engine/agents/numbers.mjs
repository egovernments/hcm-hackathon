// Every number in a text must be one of the facts the agent says it used: as digits, in words, and as a percentage.
// The idea is the report writer's: find the number, tie it to one figure, and refuse what can't be tied.
import { percent } from "../../../app/catalogue/figures.mjs";

const ONES = { zero: 0, nil: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALES = { hundred: 100, thousand: 1000, million: 1e6 };
// Amounts that can't be compared exactly, and number words of the languages people write in. An answer is in plain English.
const VAGUE = new Set(("half halves quarter quarters third thirds dozen dozens twice thrice double doubled triple tripled couple pair hundreds thousands millions billion tens lakh lakhs crore crores hazar hazaar sau "
  + "deux trois quatre cinq sept huit neuf dix onze douze treize quatorze quinze seize vingt trente quarante cinquante soixante cent cents mille moitie "
  + "ek teen chaar paanch chhe saat aath nau das bees pachas").split(" "));
const ROMAN = /^(?=[ivxlcdm]{2,}$)m*(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;
const PERCENT = /^\s*(%|percent\b|per cent\b|percentage\b)/i;
export const isNumberWord = (w) => Object.hasOwn(ONES, w) || Object.hasOwn(TENS, w) || Object.hasOwn(SCALES, w);
export const bare = (w) => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** What a fact looks like in a text. Rounded once, here, so that the model and the check see the same value. */
export function shown(fact) {
  const v = fact?.value;
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "number") return String(v);
  if (Number.isFinite(v) && isPercent(fact.unit)) return percent(v / 100).slice(0, -1);     // "95.0", by the catalogue's rule for shares
  return Number.isFinite(v) ? (Number.isInteger(v) ? v : Math.round(v * 10) / 10).toLocaleString("en-US") : null;
}

/** All numbers of a text -> [{ said, value | null, percent, next }]. value null: a number that can't be tied to anything. */
export function numbersIn(text) {
  const out = [];
  const after = (i) => ({ percent: PERCENT.test(text.slice(i)), next: bare(/^\s*([\p{L}]+)/u.exec(text.slice(i))?.[1] ?? "") });
  for (const m of text.matchAll(/[-−]?[\p{L}]*\d[\p{L}\d.,']*/gu)) {
    const said = m[0].replace(/[.,']+$/, "");
    const clean = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(said);
    out.push({ said, value: clean ? Number(said.replaceAll(",", "")) : null, ...after(m.index + said.length) });
  }
  out.push(...inWords(text, after));
  return out;
}

function inWords(text, after) {
  const words = [...text.matchAll(/\p{L}+/gu)].map((m) => ({ w: bare(m[0]), from: m.index, to: m.index + m[0].length }));
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const { w, from } = words[i];
    if (VAGUE.has(w) || ROMAN.test(w)) { out.push({ said: w, value: null, percent: false, next: "" }); continue; }
    if (!isNumberWord(w)) continue;
    let j = i;
    const near = (k) => k < words.length && /^[\s-]+$/.test(text.slice(words[k - 1].to, words[k].from));
    while (near(j + 1) && (isNumberWord(words[j + 1].w) || (words[j + 1].w === "and" && near(j + 2) && isNumberWord(words[j + 2].w)))) j++;
    const run = words.slice(i, j + 1);
    out.push({ said: text.slice(from, run.at(-1).to), value: valueOf(run.map((x) => x.w)), ...after(run.at(-1).to) });
    i = j;
  }
  return out;
}

/** "one hundred and forty two" -> 142. Digits read out one by one ("zero eight zero") are no number: null. */
function valueOf(words) {
  let total = 0, part = 0, last = null;
  for (const w of words) {
    if (w === "and") { last = null; continue; }
    if (Object.hasOwn(ONES, w)) { if (last === "one" || (last === "ten" && ONES[w] > 9)) return null; part += ONES[w]; last = "one"; }
    else if (Object.hasOwn(TENS, w)) { if (last === "one" || last === "ten") return null; part += TENS[w]; last = "ten"; }
    else if (w === "hundred") { part = (part || 1) * 100; last = "scale"; }
    else { total += (part || 1) * SCALES[w]; part = 0; last = "scale"; }
  }
  return total + part;
}

// "the two disagree", "no one", "one of them", "one medicine may be gone": no amounts. Only with exactly these words around them.
const IDIOMS = /\b(?:one medicine(?= (?:may|might|can|could)\b)|(?:the|these|those) two(?= (?:disagree|differ|contradict|conflict|do not|don['’]t|may|can|cannot|can['’]t|are|sources|statements)\b|[.,;])|(?:no|any|some|every|which|each) one(?! (?:hundred|thousand|million))|one of (?:them|these|those|the two)\b)/gi;

/** -> a list of problems, empty when every number stands in one of the facts used. */
export function numberProblems(text, used) {
  const facts = Object.values(used).filter((f) => typeof f?.value === "number").map((f) => ({ value: Number(shown(f).replaceAll(",", "")), percent: isPercent(f.unit), unit: bare(f.unit ?? "") }));
  const units = new Set(facts.map((f) => f.unit).filter(Boolean));
  return numbersIn(text.replace(IDIOMS, " ¤ ")).filter((n) => !facts.some((f) => n.value !== null && f.value === n.value && f.percent === n.percent
    && (n.percent || !units.has(n.next) || n.next === f.unit)))
    .map((n) => `the number "${n.said}" is not in facts_used`);
}
const isPercent = (unit) => ["percent", "%"].includes(unit);
