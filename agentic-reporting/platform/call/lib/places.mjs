// Is one of the caller's places in what was heard? If not: does something in it sound like one? Only ever a question to the caller, never a replacement on our own.
const VOWEL = /[aeiouy]/, MOST = 0.33, CLEAR = 0.1; // how different it may sound (0 to 1), and by how much the next place must be worse
/** Letters that sound alike become one, double ones single. "Umbellazu" -> umbelasu, "Imbella Zoo" -> imbelasu */
const sound = (t) => t.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "").replace(/oo|ou|ew/g, "u").replace(/ee|ea|ie/g, "i").replace(/ph/g, "f").replace(/th/g, "t").replace(/ck|q|c/g, "k").replace(/z/g, "s").replace(/y/g, "i").replace(/(.)\1+/g, "$1");
const swap = (a, b) => (a === b ? 0 : VOWEL.test(a) && VOWEL.test(b) ? 0.35 : /[bp]/.test(a) && /[bp]/.test(b) || /[td]/.test(a) && /[td]/.test(b) || /[mn]/.test(a) && /[mn]/.test(b) || /[lr]/.test(a) && /[lr]/.test(b) || /[vwbf]/.test(a) && /[vwbf]/.test(b) ? 0.4 : 1);
function apart(a, b) {
  let row = [0]; for (const c of b) row.push(row.at(-1) + (VOWEL.test(c) ? 0.6 : 1));
  for (const c of a) { const cost = VOWEL.test(c) ? 0.6 : 1, next = [row[0] + cost]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + cost, next[j - 1] + (VOWEL.test(b[j - 1]) ? 0.6 : 1), row[j - 1] + swap(c, b[j - 1]))); row = next; }
  return row[b.length] / Math.max(a.length, b.length, 1);
}
const words = (t) => [...t.matchAll(/[\p{L}'’-]+/gu)].map((m) => ({ w: m[0], from: m.index, to: m.index + m[0].length }));
export const names = (text, places) => { const all = new Set(words(text).map((x) => x.w.toLowerCase())); return places.some((p) => p.toLowerCase().split(/\s+/).every((w) => all.has(w))); };
/** The caller's places that are named in the text. */
export const named = (text, places) => places.filter((p) => names(text, [p]));
/** Which of these paths a report is about, for somebody who has said the place instead of choosing it: the most exact one that is named, else the one that holds all the others, else null. */
export function pathOf(text, paths) {
  const depth = (p) => p.split("/").length, hit = paths.filter((p) => names(text, [p.split("/").at(-1)])), most = Math.max(0, ...hit.map(depth)), best = hit.filter((p) => depth(p) === most);
  if (best.length === 1) return best[0];
  const over = (list) => paths.filter((p) => list.every((x) => x === p || x.startsWith(`${p}/`))).sort((a, b) => depth(b) - depth(a))[0] ?? null;
  return best.length ? over(best) ?? best[0] : over(paths);
}
/** Everyday words are no attempt at a place, however they sound. A "the" or "in" in front may be a part of it: "the umbellazu", "imbella zoo". */
const PLAIN = new Set("a about after again all also am an and any are as at away back be been before being below better big blocked boy bridge but by call camp can car child children clinic come day did do doctor does done door dose doses down drug drugs eight empty even every few fever five for forty four from gave get girl give given go gone good got has have he help her here hospital house how hundred i ill in into is it just left less like little lost many may medicine medicines more morning most mother much must my need needs new nine no none not nothing now of off on one only or other our out over people person please problem rain ran ready really road run said same school send seven she sick since six sixty small so some soon still supplies supply syringes ten than that the their them then there these they this three tired to today tomorrow too town truck twenty two until up us vaccine village very vomited vomiting waiting want wants was water we week well were what when where which who will with without yes yesterday you your team teams gloves tablets below because believe boat believes belong belongs people simple possible able table trouble double a".split(" "));
/**
 * -> { known: true } | { heard, from, to, place } one clearly closest | { heard?: undefined } nothing clear
 * `places`: the caller's own places only.
 */
export function closest(text, places) {
  if (names(text, places)) return { known: true };
  const w = words(text), found = [];
  for (let i = 0; i < w.length; i++) for (let n = 1; n <= 3 && i + n <= w.length; n++) {
    const part = w.slice(i, i + n); if (/[.!?;:]/.test(text.slice(part[0].from, part.at(-1).to))) break;
    const odd = part.filter((x) => !PLAIN.has(x.w.toLowerCase())); if (!odd.length) continue;
    if (PLAIN.has(part.at(-1).w.toLowerCase()) || (n > 1 && PLAIN.has(part[0].w.toLowerCase()) && !/^(the|a|in|an|be|below)$/i.test(part[0].w))) continue;
    const s = sound(part.map((x) => x.w).join("")), bare = s.replace(/^(?:te|in|an|a)(?=.{4})/, "");
    for (const place of places) { const p = sound(place), d = Math.min(apart(s, p), apart(bare, p), apart(s, `in${p}`), apart(s, `m${p}`)); found.push({ place, d, heard: text.slice(part[0].from, part.at(-1).to), from: part[0].from, to: part.at(-1).to }); }
  }
  found.sort((a, b) => a.d - b.d); const best = found[0], next = best && found.find((x) => x.place !== best.place);
  if (!best || best.d > MOST || (next && next.d - best.d < CLEAR)) return {};
  const small = /^(?:in|an|a)\s+/i.exec(best.heard); if (small) { best.heard = best.heard.slice(small[0].length); best.from += small[0].length; } // "in Balazu": the "in" stays where it is
  const the = /\bthe\s+$/i.exec(text.slice(0, best.from)); if (the) { best.from -= the[0].length; best.heard = text.slice(best.from, best.to); } // "The Umbellazu"
  return best;
}
