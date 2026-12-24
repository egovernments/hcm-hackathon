// Rules for questions, from ask-rules.json beside pack.yaml: old words in saved filters mean today's, and some keys belong in a list only.
// Only the JSON is read from there, never code. No file: no translation and no list-only keys. A file that can't be read or is wrong: the pack isn't used.
import { existsSync, readFileSync, statSync } from "node:fs"; import { dirname, join } from "node:path";
const plain = (x) => x !== null && typeof x === "object" && !Array.isArray(x), own = (o, k) => (typeof k === "string" && Object.hasOwn(o, k) ? o[k] : undefined);
export const NO_RULES = { oldValues: {}, listOnly: [] }, rulesFile = (pack) => join(dirname(pack), "ask-rules.json");
/** Part of what tells an old pack from a new one, so both change at the same moment. */
export const askAge = (pack) => (existsSync(rulesFile(pack)) ? String(statSync(rulesFile(pack)).mtimeMs) : "none");
export function readAskRules(pack) {
  const f = rulesFile(pack); if (!existsSync(f)) return NO_RULES; const r = JSON.parse(readFileSync(f, "utf8")), bad = (t) => { throw new Error(`ask-rules.json: ${t}`); };
  if (!plain(r)) bad("not an object"); const { oldValues = {}, listOnly = [] } = r; if (Object.keys(r).some((k) => !["$note", "oldValues", "listOnly"].includes(k))) bad("it has a rule this service doesn't know");
  if (!plain(oldValues) || Object.values(oldValues).some((w) => !plain(w) || Object.values(w).some((v) => typeof v !== "string"))) bad("oldValues must be old word: new word, for each key"); if (!Array.isArray(listOnly) || listOnly.some((k) => typeof k !== "string")) bad("listOnly must be a list of keys");
  return { oldValues, listOnly };
}
/** The same question with today's words in its filters, wherever they stand. What was given isn't changed. */
export function withNewWords(rules, x) {
  if (Array.isArray(x)) return x.map((y) => withNewWords(rules, y)); if (!plain(x)) return x;
  const words = own(rules.oldValues, x.dimension), now = (v) => own(words ?? {}, typeof v === "boolean" ? String(v) : v) ?? v;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "value" && words ? (Array.isArray(v) ? [...new Set(v.map(now))] : now(v)) : withNewWords(rules, v)]));
}
/** The list-only key this question uses for anything but a list or a filter, or null. */
export function splitsByListOnly(rules, q) {
  if (!plain(q) || q.kind === "rows" || !rules.listOnly.length) return null;
  const find = (x) => { if (typeof x === "string") return rules.listOnly.includes(x) ? x : null; if (x && typeof x === "object") for (const y of Object.values(x)) { const k = find(y); if (k) return k; } return null; };
  const { filters: _, ...rest } = q; return find(rest);
}
/** One visit's result in words is in totals only; a list uses visit_result. And one visit can't be picked out in a total. */
export const ONE_VISIT = { ok: false, kind: "refused", code: "ONE_VISIT", use: "visit_result", error: "A list of single visits shows only the grouped visit result: some reasons stand together and have the day only. The exact reason, and the speed of entry, are in totals." };
const RESULTS = ["outcome", "status", "non_delivery_reason"];
export function tellsOneVisit(shown, q) {
  if (!plain(q)) return false; const names = (x, keys) => typeof x === "string" ? keys.includes(x) : x !== null && typeof x === "object" && Object.values(x).some((y) => names(y, keys)), list = Array.isArray(q.filters) ? q.filters : [], { filters: _, ...rest } = q;
  if (names(q, ["visit_id", "quality_record"])) return true; // numbered in the order they were made
  if (q.kind !== "rows") return false;
  if (names(q, ["entry_speed"])) return true; // it counts the neighbours in the same minute, so it would tell the minute of a visit shown with its day only
  if (names(rest, RESULTS)) return true;
  // A filter by result is fine when it keeps all of the grouped reasons or none of them: then the list says no more than its own words.
  return list.some((f) => RESULTS.includes(f?.dimension) && !(f.dimension === "outcome" && ["eq", "in", "neq", "not_in"].includes(f.op) && [f.value].flat().every((v) => shown.includes(v))));
}
const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };
/** An address: JSON in it, and a board's own filters (?f_key=one,two). Changes `url` only when a word changed. */
export function newWordsInAddress(rules, url) {
  for (const [k, v] of [...url.searchParams]) { let to = v; const j = /^\s*[[{]/.test(v) ? parsed(v) : null, words = k.startsWith("f_") ? own(rules.oldValues, k.slice(2)) : null;
    if (j) { const n = withNewWords(rules, j); if (JSON.stringify(n) !== JSON.stringify(j)) to = JSON.stringify(n); } else if (words) to = own(words, v) ?? v.split(",").map((x) => own(words, x) ?? x).join(",");
    if (to !== v) url.searchParams.set(k, to); }
}
export const LIST_ONLY = { ok: false, kind: "refused", code: "LIST_ONLY", error: "This detail is shown in the list of visits only. It can't split, colour or label a figure." };
