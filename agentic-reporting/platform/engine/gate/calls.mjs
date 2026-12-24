// Words from a phone call that the caller didn't confirm (CONTRACT.md, 61): every message built on them says so, and a request shows it.
// It changes nothing else: not the health check, not the limits, not who is told.
import { inside } from "./places.mjs";
import { isWritten } from "./rules.mjs";
import { placeName } from "./texts.mjs";
import { textHasWord, wordsOf } from "./words.mjs";

/** Is one of the reports this rests on not confirmed? Upwards from each event to the nearest thing a person wrote; what was said earlier in the story doesn't count. */
export function unconfirmed(ctx, events, seen = new Set()) {
  return events.some((e) => {
    if (!e || seen.has(e.id)) return false; seen.add(e.id);
    return isWritten(e) ? e.data.confirmed === false : unconfirmed(ctx, e.causes.map((id) => ctx.core.get(id)), seen);
  });
}
/** A text with a fixed sentence at its end, once: { text, native_read }. */
export function withSentence(ctx, { text, native_read = true }, pattern, language) {
  const more = ctx.render({ pattern, facts: [], language });
  return text.includes(more.text) ? { text, native_read } : { text: `${text} ${more.text}`, native_read: native_read && more.native_read };
}

const namesOf = (path) => path.split("/").at(-1);
const holds = (words, name) => words.some((_, i) => name.every((w, k) => words[i + k] === w));
/** Does a caller name only places outside their own area? -> { place, say }, or null. The area is the one of the sign-in, never what somebody says about themself.
 *  Words that may be about somebody's health are never refused. A name counts as theirs if any place of that name lies in their area or holds it: "Belepim" is no foreign place for somebody from a ward there. */
export function callArea(ctx, who, text) {
  const person = ctx.rights.person(who); if (!person.ok || person.places === "all" || textHasWord("health", text)) return null;
  const words = wordsOf(text), all = ctx.directory.allPlaces(), areas = person.places.map((p) => Object.values(p).join("/"));
  const named = [...Map.groupBy(all, (p) => wordsOf(namesOf(p)).join(" "))].filter(([name]) => name && holds(words, name.split(" ")));
  const theirs = (p) => areas.some((a) => inside(a, p) || inside(p, a));
  if (!named.length || named.some(([, places]) => places.some(theirs))) return null;
  const place = named[0][1][0];
  return { place, say: `You can only report for ${areas.map(placeName).join(" and ")}. ${namesOf(place)} is outside your area, so this wasn't passed on.` };
}
