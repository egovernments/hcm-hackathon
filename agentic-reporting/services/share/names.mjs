// Known names of people don't go to an AI model: they are replaced by "[name]", as phone numbers are. For the engine and the campaign desk; health.mjs decides before this whether the text may go at all.
// "Known" is a name in our own lists: the accounts of platform/identity (a link to the live folder in a release), and everybody who is signed in, until an hour after their last request. Only kept in memory, never written or logged.
// The accounts are read once, at the first use: one added later is known when that person signs in, or after a restart. Without a list of accounts namesReady() is false, and then no free text may go to a model.
// What it can't do: a name in no list, a nickname or a misspelt name stays in the text. A name that is also an ordinary word ("May") goes only as part of the full name.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// A check that can't be loaded must not stop whoever uses this file: they hold every text back without it. Until then no word counts as an everyday one, so more is taken out, never less.
let healthOf = () => "doubtful"; try { ({ healthOf = healthOf } = await import("./health.mjs")); } catch { /* agents/keep.mjs says it */ }

const ACCOUNTS = join(import.meta.dirname, "../../platform/identity/tenants");
const tidy = (s) => String(s ?? "").normalize("NFKC").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();
const small = (s) => tidy(s).toLowerCase();
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ -]+/g, "[\\s-]+");
/** Is it a word people use for everyday matters? The health check knows those. */
const everyday = (word) => healthOf(`the ${word}`) === "ordinary" || healthOf(`${word} medicine`) === "ordinary";

export const KEPT_MS = 3_600_000; // whoever signed in is known for an hour after their last request, then forgotten; the sign-in library doesn't tell us when somebody leaves
/** -> { learn(name, keepMs), without(text, { places }), count() }. `list`: the names it starts with; they stay. */
export function makeNames(list = [], { clock = Date.now } = {}) {
  const people = new Map(); let made = null; // name -> { until, forms }
  function forget() { const now = clock(); for (const [n, p] of people) if (p.until <= now) { people.delete(n); made = null; } }
  function learn(name, keepMs = Infinity) {
    const n = small(name).slice(0, 120), had = people.get(n), until = clock() + keepMs; if (had) { had.until = Math.max(had.until, until); return; }
    const words = n.split(/[\s,-]+/).filter(Boolean), forms = words.filter((w) => [...w].length > 2 && !everyday(w)); if (words.length > 1 && !words.every(everyday)) forms.push(n);
    if (forms.length) { people.set(n, { until, forms }); made = null; }
  }
  for (const n of list) learn(n);
  const forms = () => [...new Set([...people.values()].flatMap((p) => p.forms))].sort((a, b) => b.length - a.length);
  /** `places`: their names stay, also where a person is called the same. */
  function without(text, { places = [] } = {}) {
    const keep = new Set(places.filter((p) => typeof p === "string").flatMap((p) => small(p).split("/")).filter(Boolean));
    forget(); made ??= forms().map((n) => ({ n, sign: new RegExp(`(?<![\\p{L}\\p{N}])${escaped(n)}(?![\\p{L}\\p{N}])`, "giu") }));
    let t = String(text).normalize("NFKC"); const held = [];
    // a place of several words keeps every one of them
    for (const p of [...keep].sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped(p)}(?![\\p{L}\\p{N}])`, "giu"), (x) => `\u0001${held.push(x) - 1}\u0001`);
    for (const { sign } of made) t = t.replace(sign, "[name]");
    t = t.replace(/\[name\](?:[\s-]+\[name\])+/g, "[name]"); // a first and a last name are one person
    return t.replace(/\u0001(\d+)\u0001/g, (_, i) => held[i] ?? "");
  }
  return { learn, without, count: () => { forget(); return people.size; } };
}

/** The names of the accounts in a folder; not of those that only test the sign-in ("Unknown Role", marked `broken`). One file that can't be read, and there is no list: half of one would let names through unnoticed. */
export function accounts(dir) {
  const names = readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")).people.filter((p) => !p.broken).map((p) => tidy(p.name))).filter(Boolean);
  if (!names.length) throw Object.assign(new Error("no account"), { code: "EMPTY" });
  return names;
}
const known = makeNames(); let ready = false, told = false;
/** Is the list of accounts there? It's tried again each time until it is. NAMES_LIST: another folder, for tests. */
export function namesReady() {
  if (ready) return true;
  try { for (const n of accounts(process.env.NAMES_LIST || ACCOUNTS)) known.learn(n); ready = true; }
  catch (e) { if (!told) console.error(`names: the list of accounts can't be read, so nothing that somebody wrote goes to a model. ${e.code ?? e.name}`); told = true; }
  return ready;
}
/** For whoever signs in. */
export const learnName = (name) => known.learn(name, KEPT_MS);
export const withoutNames = (text, options) => { namesReady(); return known.without(text, options); }, namesKnown = () => { namesReady(); return known.count(); };
