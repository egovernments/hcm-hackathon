// Fixed word lists for what must not depend on a model. They can start a rule, never stop one.
import { join } from "node:path";
import { freeText } from "../core/event.mjs";
import { readYaml } from "./yaml.mjs";

/** Small letters, without accents and without the dot under Hindi letters, which many people leave out. "doesn't", "doesn’t" and "doesnt" are one word. */
const plain = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f\u093c\p{Cf}]/gu, "").toLowerCase().replace(/(?<=[a-z]{2})n[^\p{L}\p{M}\p{N}]t(?![\p{L}\p{M}])/gu, "nt");
export const wordsOf = (t) => plain(t).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

// A phrase is a list of steps. A step takes the words from place `i` and gives every place where it may end; word by word, so that a long list costs nothing at the start.
const same = (w) => { const p = plain(w), open = p.endsWith("*"), s = open ? p.slice(0, -1) : p; return open ? (x) => x.startsWith(s) : (x) => x === s; };
const NONE = [];
const oneOf = (w) => { const tests = w.split("/").map(same); return (words, i) => (i < words.length && tests.some((f) => f(words[i])) ? [i + 1] : NONE); };
const phrase = (text, names = {}) => { const steps = text.replace(/n't/g, "nt").replace(/['’]/g, " ").split(/\s+/).map((w) => names[w] ?? oneOf(w)); return (words, i) => { let ends = steps[0](words, i); for (let k = 1; k < steps.length && ends.length; k++) ends = [...new Set(ends.flatMap((e) => steps[k](words, e)))]; return ends; }; };
/** Each place of a message is worked out once, however many phrases ask for it. */
const once = (step) => { let of, known; return (words, i) => { if (of !== words) { of = words; known = []; } return (known[i] ??= step(words, i)); }; };
const any = (list, names) => { const all = list.map((t) => phrase(t, names)); return once((words, i) => { let out = NONE; for (const f of all) { const ends = f(words, i); if (ends.length) out = out.length ? [...new Set([...out, ...ends])] : ends; } return out; }); };
const upTo = (n, step) => once((words, i) => { let now = [i]; const all = new Set(now); for (let k = 0; k < n; k++) { now = now.flatMap((e) => step(words, e)).filter((e) => !all.has(e)); now.forEach((e) => all.add(e)); } return [...all]; });
const anywhere = (step) => (words) => words.some((_, i) => step(words, i).length > 0);

/** Signs that count only when the message is about a person, and not when a thing stands just before them: up to two other words in between, none of them a person. */
function about({ child, who, not, between, things, signs }) {
  const names = { "<child>": any(child), "<not>": any(not) }, person = any([...child, ...who]), thing = any(things);
  names["…"] = upTo(4, any(between, names));
  const sign = any(signs, names), somebody = anywhere(person);
  const ofThing = (words, i) => { for (let j = Math.max(0, i - 4); j < i; j++) for (const e of thing(words, j)) if (e <= i && i - e <= 2 && !words.slice(e, i).some((_, k) => person(words, e + k).length)) return true; return false; };
  return (words) => somebody(words) && words.some((_, i) => sign(words, i).length > 0 && !ofThing(words, i));
}
function read(file) {
  const { data: { people, ...lists }, hash } = readYaml(join(import.meta.dirname, file)), found = [anywhere(any(Object.values(lists).flat())), ...Object.values(people).map(about)];
  let last = null, answer = false; // several rules ask about the same message, one after the other
  return { hash, test: (text) => { if (text !== last) { const words = wordsOf(text); answer = found.some((f) => f(words)); last = text; } return answer; } };
}
const LISTS = { health: read("health-words.yaml") };

export const WORD_LISTS = Object.keys(LISTS);
/** Does what somebody wrote in this event hold a word of the list? */
export const hasWord = (list, event) => textHasWord(list, freeText(event) ?? "");
export const textHasWord = (list, text) => LISTS[list].test(text);
