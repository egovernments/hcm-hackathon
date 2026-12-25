// "Tell the warehouse", "send more medicine to Triavizu", "ask them again": the model recognises the wish, and this checks each part of it against the caller's own words.
// Nothing is asked for here. The engine reads the request back (POST /api/warehouse/check), and only the caller's yes sends it.
import { numbersIn } from "../../engine/agents/numbers.mjs";
import { closest, named } from "./places.mjs";

const STOP = /^\W*(?:no\W+)?(?:wait|stop|hold on|never ?mind|forget|leave it)\b|\b(?:don['’]?t|do not|not|never)\s+(?:\w+\s+){0,2}(?:tell|ask|send|contact|call|order)\b/i;
const PAST = /^\W*(?:(?:and|so|but|okay|ok)\W+)*(?:did|has|have|had|was|were|is|are|who|when|how|what|why|which)\b/i; // "Did you ask the warehouse?" wants to know something
const ABOUT = /\b(?:warehouse|store|depot|medicines?|tablets?|doses?|box(?:es)?|stock|suppl(?:y|ies)|more|again|them)\b/i;
const PLAIN = /^(?:(?:some|more|the|new|any|other)\s+)*(?:medicines?|medication|tablets?|drugs?|stock|supplies|doses?|box(?:es)?|it)?$/i;
const PEOPLE = /^\W*(?:\w+\W+){0,1}(?:children|child|kids|people|persons|families|family|mothers|teams?|villages?|days?|hours?|minutes?)\b/i;
const MED = "(?:medicines?|medication|tablets?|spaq|doses|stock)", OUT = new RegExp(`\\b${MED}\\b[^.!?]{0,30}\\b(?:(?:run|running|ran) out|finished|used up|gone|empty)\\b|\\b(?:no|out of)(?: more)? ${MED}\\b|\\b(?:run|running|ran) out of ${MED}\\b`, "i"), NOT_OUT = /\b(?:not|never|nobody|no longer)\b|n['’]t\b/i;
/** Medicine is running out, in the plain words for it: then an officer is offered the warehouse even if the model overlooks it. The offer is only a question. */
export const shortage = (t) => OUT.test(t) && !NOT_OUT.test(t);
const list = (t) => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** How many, in digits: "60 doses", "60 boxes" or "60". Tablets, packs and bottles stay what they are: the engine says itself that it can't pass such an amount on. null if no amount of medicine was named. */
export function amount(given, text) {
  const want = numbersIn(given ?? "").filter((n) => n.value !== null); if (want.length !== 1 || !Number.isInteger(want[0].value) || want[0].value < 1) return null;
  for (const n of numbersIn(text)) if (n.value === want[0].value) { const at = text.toLowerCase().indexOf(n.said.toLowerCase()), rest = at < 0 ? "" : text.slice(at + n.said.length); if (PEOPLE.test(rest)) continue; const unit = /^\W*(?:more\s+)?(dose|box|tablet|pack|bottle)/i.exec(rest)?.[1].toLowerCase(); return `${n.value}${unit ? ` ${unit}${unit === "box" ? "es" : "s"}` : ""}`; }
  return null;
}
/**
 * w: what the model filled in, { wish: none | ask | again | shortage, place, medicine, quantity }. earlier: what was said before in this call, the draft first.
 * -> { place, medicine, quantity, again } | { outside: true } | null. place null: the desk asks which one.
 */
export function wishOf(w, { text, earlier = "", places = [], outside = () => false }) {
  if (!w || w.wish === "none" || STOP.test(text) || (w.wish !== "shortage" && (PAST.test(text) || !ABOUT.test(text)))) return null;
  const here = named(text, places), near = here.length ? null : closest(text, places).place; let place = here.length === 1 ? here[0] : near ?? null;
  if (!place && !here.length) { if (outside()) return { outside: true }; const before = places.find((p) => p === w.place); if (before && named(earlier, [before]).length) place = before; } // "there"
  const heard = new Set(list(`${text} ${earlier}`)), medicine = String(w.medicine ?? "").trim();
  return { place, medicine: medicine && medicine.length <= 60 && !PLAIN.test(medicine) && list(medicine).every((x) => heard.has(x)) ? medicine : null, quantity: amount(w.quantity, text), again: w.wish === "again" };
}
