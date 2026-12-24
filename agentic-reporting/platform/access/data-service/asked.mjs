// Who asked what: one line for each request to the data service, in a file a day (mode 600, kept 30 days). For the audit page.
// It holds the question, never the answer: no figures, no number of rows. Codes of distributors and anything typed to search for are left out.
// Writing goes on beside the answer. If it fails, that is said once in the service's log, and the answer goes out as always.
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const short = (x) => String(x).slice(0, 80), list = (x) => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]), key = (x) => (/^[\w.:-]{1,80}$/.test(String(x)) ? String(x) : "not a key");
const TYPED = new Set(["contains"]);
const out = (f, closed) => closed.has(f?.dimension) || TYPED.has(f?.op);
/** Does the line leave out a value? Then the statement, which holds it too, is not written either. */
export const leavesOut = (q, closed) => list(q?.filters).some((f) => out(f, closed));
/** The roles whose statements are written, because they may read their own on the audit page. A partner's never are, whatever stands here. */
export const SQL_ROLES = ["analyst"];
/** Is the statement left out? For every other role, and for questions with a value that the line leaves out. In doubt: left out. */
export const noStatement = (w, queries, closed, roles = SQL_ROLES) => !w?.ok || w.version === "partner" || !roles.includes(w.role) || Object.values(queries ?? {}).some((q) => leavesOut(q, closed));
/** One question in the words of the pack. `closed`: splits whose values are left out. */
export function questionLine(q, result, closed = new Set()) {
  if (!q || typeof q !== "object") return { kind: "unreadable", measures: [], splits: [], filters: [], time: null, result };
  const t = q.time, time = !t || typeof t !== "object" ? null : Object.fromEntries(["last", "from", "to", "period", "offset", "count"].filter((k) => t[k] !== undefined).map((k) => [k, short(t[k])]));
  const filters = list(q.filters).slice(0, 20).map((f) => ({ dimension: key(f?.dimension), op: key(f?.op), value: out(f, closed) ? "left out" : Array.isArray(f?.value) ? f.value.slice(0, 30).map(short) : short(f?.value) }));
  const measures = [...list(q.measure), ...list(q.measures), ...(q.kind === "rows" ? list(q.columns) : [])].slice(0, 30).map(key), splits = [...list(q.dimension), ...list(q.by), ...(q.kind === "series" ? [q.grain ?? "day"] : [])].map(key);
  return { kind: key(q.kind ?? "other"), ...(q.entity ? { entity: key(q.entity) } : {}), measures, splits, filters, time, result };
}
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
      const { asked, w, P } = x, results = x.results ?? {}, closed = new Set(P?.data.splits.distributors.keys ?? []), of = Object.entries(asked?.queries ?? {}).slice(0, 40), code = x.refused ?? null;
      const how = (id) => { if (code) return code; const r = results[id]; if (typeof r === "string") return /^\{"ok":true/.test(r) ? "answered" : "not answered"; return r === undefined && res.statusCode === 200 && !x.results ? "answered" : r?.ok ? "answered" : r?.code ?? "not answered"; };
      files.write({ at: new Date(x.t).toISOString(), id: x.id, tenant: w?.tenant ?? x.tenant ?? null, person: x.who, role: w?.role ?? null, tool: x.tool, how: x.how, run: x.run ?? null, turn: x.turn ?? null, area: x.area ?? null, areas: areasOf(w), self: x.self === true, path: x.path, questions: of.map(([id, q]) => questionLine(q, how(id), closed)), fresh: x.fresh, refused: code, status: res.statusCode, ms: Date.now() - x.t });
    } catch (e) { console.error(`The log of questions: ${e.message}`); }
  } };
}
/** For a private data server: what makes it note its statements (asked-sql.mjs), or nothing without a folder. */
export const noting = (dir, data, reader) => dir ? { args: ["--import", join(import.meta.dirname, "asked-sql.mjs")], env: { ASKED_DIR: dir, ASKED_CLOSED: closedNames(data).join(","), ASKED_DATABASE: new URL(reader.replace(/^clickhouse:/, "http:")).origin } } : { args: [], env: {} };
/** What a private data server is told about the request a question belongs to. */
export const named = (line) => ({ "x-asked-id": line.id, ...(line.cut ? { "x-asked-cut": "1" } : {}) });
/** The line of a request that has just come in. */
export const lineOf = (req) => ({ t: Date.now(), id: randomUUID(), tool: String(req.headers["x-app"] ?? "").slice(0, 40).replace(/[^\w.:-]/g, "") || null, path: String(req.url).split("?")[0].split("/")[3]?.slice(0, 40).replace(/[^\w.-]/g, "") || "catalogue", fresh: 0 });
/** The question in an address: explain, export and rows carry one there. */
export const inAddress = (url) => { let q = null; try { q = JSON.parse(url.searchParams.get("q") ?? ""); } catch { /* none */ } return { queries: q && typeof q === "object" ? { q } : {} }; };
