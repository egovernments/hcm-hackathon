// Who asked what: one line for each request to the data service, in a file a day (mode 600, kept 30 days). For the audit page.
// It holds the question, never the answer: no figures, no number of rows. Only what is known is written:
// names from the catalogue, and a value only if it is in the data (known.mjs), in a filter that is open to that person, in an answered question.
// Everything else is "left out" or "not known".
// Writing goes on beside the answer. If it fails, that is said once in the service's log, and the answer goes out as always.
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const short = (x) => String(x).slice(0, 80), list = (x) => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
const KINDS = new Set(["breakdown", "series", "value", "rows", "points", "data_up_to"]), OPS = new Set(["eq", "neq", "in", "not_in", "gte", "lte", "between", "subtree", "segment", "contains"]), GRAINS = new Set(["hour", "day", "week", "month", "quarter", "year"]);
const DAY = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]\d\d:\d\d)?)?$/, WHOLE = (x) => Number.isInteger(x) && Math.abs(x) <= 500;
const TIME = { last: (x) => /^[1-9]\d{0,3}[hdwmy]$/.test(x), from: (x) => typeof x === "string" && DAY.test(x), to: (x) => typeof x === "string" && DAY.test(x), period: (x) => GRAINS.has(x), offset: WHOLE, count: WHOLE };
/** The names that exist: from the catalogue (both packs) and the list of places. `closed`: splits whose values are never written. */
export function knownNames(packs, places, levels, closed, values = new Map()) {
  const keys = (part) => new Set(packs.filter(Boolean).flatMap((p) => list(p[part]).map((x) => x.key))), measures = keys("measures"), splits = keys("dimensions");
  return { measures, splits, columns: new Set([...measures, ...splits]), entities: new Set(packs.filter(Boolean).flatMap((p) => Object.keys(p.entities ?? {}))), places: new Map(levels.map((l) => [l, new Set(places.map((p) => p[l]).filter(Boolean))])), values, closed: new Set(closed) };
}
/** Is this filter one whose value may be written at all? `hidden`: what is closed to this person. */
const open = (f, known, hidden) => known.splits.has(f?.dimension) && !known.closed.has(f.dimension) && !hidden.has(f.dimension) && OPS.has(f.op) && f.op !== "contains";
/** Is this word in the data? Places have their own list. No exception: what isn't there is never written. */
const inData = (f, known, x) => ["string", "number", "boolean"].includes(typeof x) && (known.places.get(f.dimension)?.has(x) || known.values.get(f.dimension)?.has(String(x))) === true;
const mayWrite = (f, known, hidden) => open(f, known, hidden) && list(f.value).length > 0 && list(f.value).every((x) => inData(f, known, x));
function valueOf(f, answered, known, hidden) {
  if (!answered || !open(f, known, hidden)) return "left out";
  const word = (x) => (inData(f, known, x) ? short(x) : "not known"); return Array.isArray(f.value) ? f.value.slice(0, 30).map(word) : word(f.value);
}
const parts = (q) => ({ measures: [...list(q.measure), ...list(q.measures)], columns: q.kind === "rows" ? list(q.columns) : [], splits: [...list(q.dimension), ...list(q.by)] });
/** Does the line leave out anything? Then the statement, which would hold it too, is not written either. */
export function leavesOut(q, known, hidden = new Set()) {
  if (!q || typeof q !== "object") return true; const p = parts(q), t = q.time;
  return !KINDS.has(q.kind) || (q.entity !== undefined && !known.entities.has(q.entity)) || !p.measures.every((x) => known.measures.has(x)) || !p.columns.every((x) => known.columns.has(x)) || !p.splits.every((x) => known.splits.has(x)) || (q.grain !== undefined && !GRAINS.has(q.grain))
    || (t !== undefined && t !== null && (typeof t !== "object" || Object.entries(t).some(([k, x]) => !TIME[k]?.(x)))) || (q.filters !== undefined && !Array.isArray(q.filters)) || list(q.filters).some((f) => !mayWrite(f, known, hidden));
}
/** The roles whose statements are written, because they may read their own on the audit page. A partner's never are, whatever stands here. */
export const SQL_ROLES = ["analyst"];
/** Is the statement left out? For every other role, and for questions with a value that the line leaves out. In doubt: left out. */
export const noStatement = (w, queries, known, hidden, roles = SQL_ROLES) => {
  try { return !w?.ok || w.version === "partner" || !roles.includes(w.role) || Object.values(queries ?? {}).some((q) => leavesOut(q, known, hidden)); } catch { return true; } // the log never stops an answer
};
/** One question in the words of the catalogue. A value is written only if the question was answered. */
export function questionLine(q, result, known, hidden = new Set()) {
  if (!q || typeof q !== "object") return { kind: "unreadable", measures: [], splits: [], filters: [], time: null, result };
  const from = (names) => (x) => (typeof x === "string" && names.has(x) ? x : "not known"), p = parts(q), t = q.time;
  const time = !t || typeof t !== "object" ? null : Object.fromEntries(Object.keys(TIME).filter((k) => t[k] !== undefined).map((k) => [k, TIME[k](t[k]) ? t[k] : "left out"]));
  const filters = list(q.filters).slice(0, 20).map((f) => ({ dimension: from(known.splits)(f?.dimension), op: OPS.has(f?.op) ? f.op : "not known", value: valueOf(f, result === "answered", known, hidden) }));
  const splits = [...p.splits.map(from(known.splits)), ...(q.kind === "series" ? [GRAINS.has(q.grain ?? "day") ? q.grain ?? "day" : "not known"] : [])];
  return { kind: KINDS.has(q.kind) ? q.kind : "not known", ...(q.entity ? { entity: from(known.entities)(q.entity) } : {}), measures: [...p.measures.map(from(known.measures)), ...p.columns.map(from(known.columns))].slice(0, 30), splits: splits.slice(0, 30), filters, time, result };
}
/** The program that asked, by the name it gives in x-app. That text comes from outside, so only names we know are written; a new program of ours goes into this list. */
const TOOLS = new Set(["v1", "export", "share", "chat", "engine", "bridge", "console", "writer", "tasks", "reading", "reconcile", "warehouse-check", "access-gap-check", "pairs-test", "sharing-test", "askedcheck"]);
export const toolOf = (x) => (x === undefined || x === "" ? null : TOOLS.has(x) ? x : "not known");
/** The part of the address that was asked, if it is one of ours. */
const PATHS = new Set(["catalogue", "query", "explain", "export", "rows", "pack", "places", "lists"]);
export const pathOf = (x) => (!x ? "catalogue" : PATHS.has(x) ? x : "not known");
/** The places the policy allows, as whole paths from the state down. []: the whole tenant. null: the request ended before that was known. */
export const areasOf = (w) => (!w?.ok || w.places === undefined ? null : w.places === "all" ? [] : w.places.map((p) => ["state", "lga", "ward", "facility", "community"].filter((l) => p[l]).map((l) => p[l]).join("/")));
/** Every column the policy closes to somebody. A statement that names one is not written, whoever asked: its reader may not know the name. */
export const closedNames = (p) => [...new Set(["nobody", "exact_places", "visit_times", "visit_reasons", "distributors", "below_facility", "whole_campaign_text"].flatMap((k) => p.columns[k]))].filter((x) => /^\w+$/.test(x));
export const namesOne = (closed) => { const r = closed.length ? new RegExp(`(?<![A-Za-z0-9])(?:${closed.join("|")})(?![A-Za-z0-9])`) : null; return (sql) => !r || r.test(sql); };
/** A statement as ClickHouse runs it: its values travel in the address (param_p1=…), the text has only {p1:String}. */
export function filledIn(sql, address) {
  const p = new URL(address).searchParams; return sql.replace(/\{(\w+):([^{}]+)\}/g, (all, k) => (p.has(`param_${k}`) ? `'${p.get(`param_${k}`).replace(/'/g, "''")}'` : all));
}
/** The statement's address with the request's id as its comment. A comment that is there already stays: it is the chat's turn number (turn.mjs). */
export const withId = (address, id) => (new URL(address).searchParams.has("log_comment") ? address : `${address}&log_comment=${id}`);
/** Files of one kind, a file a day. `write` never throws and never waits. */
export function dayFiles(dir, name, { days = 30, most = 200_000_000, now = () => Date.now(), tell = (m) => console.error(m) } = {}) {
  const file = new RegExp(`^${name}-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$`); let waiting = [], busy = null, today = null, size = 0, told = false;
  const said = (m) => { if (!told) { told = true; try { tell(m); } catch { /* nothing more to do */ } } };
  async function flush() {
    while (waiting.length) {
      const lines = waiting; waiting = [];
      try {
        const t = now(), day = new Date(t).toISOString().slice(0, 10), to = join(dir, `${name}-${day}.jsonl`);
        if (day !== today) { await mkdir(dir, { recursive: true, mode: 0o700 }); const last = new Date(t - days * 864e5).toISOString().slice(0, 10); for (const f of await readdir(dir)) { const m = file.exec(f); if (m && m[1] < last) await rm(join(dir, f)); } size = await stat(to).then((s) => s.size, () => 0); today = day; told = false; }
        if (size > most) { said(`${to} is full: nothing more is written today`); continue; }
        const text = lines.join(""); await appendFile(to, text, { mode: 0o600 }); size += text.length;
      } catch (e) { said(`The log of questions can't be written: ${e.message}`); }
    }
  }
  return { write(x) { try { if (waiting.length > 5000) return said("The log of questions is behind: some lines are missing"); waiting.push(`${JSON.stringify(x)}\n`); busy ??= flush().finally(() => { busy = null; }); } catch (e) { said(`The log of questions can't be written: ${e.message}`); } }, idle: async () => { while (busy) await busy; } };
}
/** One line for each request, written when it ends. Without a folder: null, and nothing is written. */
export function askedLog(dir) {
  if (!dir) return null; const files = dayFiles(dir, "asked");
  return { idle: files.idle, answered(x, res) {
    try {
      const { asked, w } = x, results = x.results ?? {}, of = Object.entries(asked?.queries ?? {}).slice(0, 40), code = x.refused ?? null;
      const how = (id) => { if (code) return code; const r = results[id]; if (typeof r === "string") return /^\{"ok":true/.test(r) ? "answered" : "not answered"; return r === undefined && res.statusCode === 200 && !x.results ? "answered" : r?.ok ? "answered" : r?.code ?? "not answered"; };
      files.write({ at: new Date(x.t).toISOString(), id: x.id, tenant: w?.tenant ?? x.tenant ?? null, person: x.who, role: w?.role ?? null, tool: x.tool, how: x.how, run: x.run ?? null, turn: x.turn ?? null, account: x.account ?? null, area: x.area ?? null, areas: areasOf(w), self: x.self === true, path: x.path, questions: of.map(([id, q]) => questionLine(q, how(id), x.known, x.hidden)), fresh: x.fresh, refused: code, status: res.statusCode, ms: Date.now() - x.t });
    } catch (e) { console.error(`The log of questions: ${e.message}`); }
  } };
}
/** For a private data server: what makes it note its statements (asked-sql.mjs), or nothing without a folder. */
export const noting = (dir, data, reader) => dir ? { args: ["--import", join(import.meta.dirname, "asked-sql.mjs")], env: { ASKED_DIR: dir, ASKED_CLOSED: closedNames(data).join(","), ASKED_DATABASE: new URL(reader.replace(/^clickhouse:/, "http:")).origin } } : { args: [], env: {} };
/** What a private data server is told about the request a question belongs to. */
export const named = (line) => ({ "x-asked-id": line.id, ...(line.cut ? { "x-asked-cut": "1" } : {}) });
/** The line of a request that has just come in. */
export const lineOf = (req) => ({ t: Date.now(), id: randomUUID(), tool: toolOf(req.headers["x-app"]), path: pathOf(String(req.url).split("?")[0].split("/")[3]), fresh: 0 });
/** The question in an address: explain, export and rows carry one there. */
const inAddress = (url) => { let q = null; try { q = JSON.parse(url.searchParams.get("q") ?? ""); } catch { /* none */ } return { queries: q && typeof q === "object" ? { q } : {} }; };
/** What is asked, what may be written of it for this person (`line.w`), and whether the statement stays out. */
export function askedNow(line, asked, url, { known, hide }) {
  const { queries } = asked ? { queries: { ...asked.queries } } : inAddress(url), hidden = hide[line.w.tenant]?.[line.w.role] ?? new Set();
  Object.assign(line, { asked: { queries }, known, hidden, cut: noStatement(line.w, queries, known, hidden) });
}
