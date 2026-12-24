// What each person may see of the questions to the data service and their SQL, for the Audit page's tabs "Queries" and "SQL".
// The rule (24 December 2026): everybody sees their own and nobody else's, national and state too. An administrator sees nothing.
// SQL is closed unless the reader's role is on one list, `auditSql` in config.mjs (`me.sql` here). Partners never get it, whatever the list says.
import { createReadStream } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

const OPEN = new Set(["campaign", "campaign_type", "cycle", "country", "state", "lga", "ward", "facility"]); // the filters a partner reads back
const ROLES = ["national", "state", "analyst", "district", "supervisor", "partner"];
const inside = (path, places) => places.some((p) => path === p || path.startsWith(`${p}/`));
/** Whole paths from the state down. null: the line names none, or names them in a way we don't know, which counts as none. */
const areasOf = (line) => Array.isArray(line.areas) && line.areas.every((a) => typeof a === "string" && a) ? line.areas : null;

/** Asked by somebody who was signed in, or by a scheduled run in their name. "demo" is only a header with a role in it, and a header is not a person: it counts where a copy says so (`demo`).
 * A name can be given to somebody else later, an account's number (`account`, Keycloak's sub) can't, so a line without the right number is nobody's. */
const PROVEN = new Set(["token", "ticket"]), proven = (me, line) => (PROVEN.has(line.how) && Boolean(me.account) && line.account === me.account) || (me.demo === true && line.how === "demo");

/** `me`, as they are today: { key: "HCMDEMO.district", account: "<sub>", tenant, role, places: ["Zemebodor/Belepim"], demo: false, sql: false }. National has no places: no limit. */
function mayRead(me, line) {
  if (!me?.key || !ROLES.includes(me.role) || !line.tenant || line.tenant !== me.tenant || line.person !== me.key || !proven(me, line)) return false;
  // Their own, but only as far as today's role and places reach: a wider role from before opens nothing.
  if (line.role !== me.role) return false;
  if (me.role === "national") return true;
  const places = Array.isArray(me.places) ? me.places.filter(Boolean) : [], areas = areasOf(line);
  return places.length > 0 && (areas?.length ? areas.every((a) => inside(a, places)) : areas === null && Boolean(line.refused));
}
/** What somebody asked with their own sign-in through a program that gives no name (the report writer, December 2026) is theirs all the same, not a test's. */
const toolOf = (line) => line.tool ?? (PROVEN.has(line.how) ? "unnamed" : null);
const list = (x) => Array.isArray(x) ? x : [];
export const sqlOpen = (me) => me?.sql === true && me.role !== "partner" && ROLES.includes(me.role);
export const maySeeSql = (me, line) => sqlOpen(me) && mayRead(me, line);

/** One line as its own person may see it, or null. Built up from named fields, so a new field in the log shows nowhere by itself. */
export function seen(me, line) {
  if (!mayRead(me, line)) return null;
  const partner = me.role === "partner", refused = Boolean(line.refused);
  const questions = list(line.questions).map((q) => ({
    kind: q.kind, measures: list(q.measures), splits: list(q.splits), time: q.time ?? null,
    filters: list(q.filters).filter((f) => !partner || OPEN.has(f.dimension)).map((f) => ({ dimension: f.dimension, op: f.op, value: f.value })),
    result: q.result === "answered" ? "answered" : partner ? "not answered" : q.result,
  }));
  return { id: line.id, at: line.at, tool: toolOf(line), self: line.self === true, run: line.run ?? null, turn: ["string", "number"].includes(typeof line.turn) ? line.turn : null, area: areasOf(line)?.join(", ").replaceAll("/", ", ") || null, questions,
    outcome: refused ? "refused" : questions.some((q) => q.result !== "answered") ? "partly" : "done",
    ...(!partner && { ...(refused && { reason: line.refused }), ms: line.ms, fromMemory: line.fresh === 0 && !refused && questions.length > 0 }) };
}
/** Our own tools, by the name they give themselves. Everything else is a test program, and counts only when asked for, before the list is cut. */
const TOOLS = new Set(["v1", "reading", "chat", "console", "export", "writer", "share", "bridge", "engine", "unnamed"]);
const byTool = (f) => (l) => Boolean(f.programs) || (TOOLS.has(l.tool) && l.self !== true);
const wants = (f) => (l) => inTime(f)(l) && (!f.outcome || (f.outcome === "refused" ? l.outcome === "refused" : f.outcome === "done" ? l.outcome === "done" : l.outcome === "partly"));
export function queriesFor(me, lines, f = {}, limit = 300) {
  const all = lines.map((l) => seen(me, l)).filter(Boolean).filter(wants(f)), kept = all.filter(byTool(f)).sort((a, b) => a.at < b.at ? 1 : -1);
  return { entries: kept.slice(0, limit), more: kept.length > limit, programs: all.length - kept.length };
}
/** The names in the rule file no reader may learn, or only some may: `columns:` in policy.yaml. Without them no statement is shown. */
export function closedNames(policy) {
  const part = /^columns:\n([\s\S]*?)(?=^\S)/m.exec(policy)?.[1] ?? "", names = new Set(["lat", "lon"]);
  for (const k of ["nobody", "exact_places", "visit_times", "visit_reasons", "distributors", "per_distributor", "below_facility", "whole_campaign_text"]) {
    const l = new RegExp(`^  ${k}: \\[([^\\]]*)\\]`, "m").exec(part)?.[1]; if (!l) throw new Error(`the rule file has no list "${k}"`);
    for (const n of l.split(",")) names.add(n.trim());
  }
  return names;
}
/** A made name such as __d_community or __m_outcome says the same as the column's own. */
const namesClosed = (sql, closed) => (sql.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).some((w) => closed.has(w) || closed.has(w.replace(/^__[a-z]_+/, "")));
/** Only through a line that is the reader's own: the statements themselves name nobody. */
export function sqlFor(me, lines, statements, closed, f = {}, limit = 300) {
  if (!closed?.size) throw new Error("the closed names are needed");
  const own = new Map(lines.filter((l) => maySeeSql(me, l)).map((l) => [l.id, { ...l, tool: toolOf(l) }]));
  const all = statements.filter((s) => own.has(s.id) && (!f.id || s.id === f.id) && inTime(f)(s) && (f.id || byTool(f)(own.get(s.id)))).sort((a, b) => a.at < b.at ? 1 : -1);
  return { open: sqlOpen(me), entries: all.slice(0, limit).map((s) => ({ id: s.id, at: s.at, ok: s.ok === true, ms: s.ms, sql: typeof s.sql === "string" && !namesClosed(s.sql, closed) ? s.sql : null, tool: own.get(s.id).tool })), more: all.length > limit };
}
const DAYS = 3, KEPT = 31, MOST = 5_000, inTime = (f) => (l) => (!f.from || l.at >= f.from) && (!f.to || l.at <= f.to);
/** The log's files for these days, or the latest three. One day more on each side: a file's day may begin at another hour than the reader's. */
async function files(dir, kind, { from, to } = {}) {
  const day = (t, n) => new Date(Date.parse(t) + n * 864e5).toISOString().slice(0, 10), a = from && !Number.isNaN(Date.parse(from)) ? day(from, -1) : "", b = to && !Number.isNaN(Date.parse(to)) ? day(to, 1) : "9";
  const all = (await readdir(dir)).map((f) => new RegExp(`^${kind}-(\\d{4}-\\d\\d-\\d\\d)\\.jsonl$`).exec(f)).filter((m) => m && m[1] >= a && m[1] <= b).map((m) => m[0]).sort().reverse();
  return all.slice(0, a ? KEPT : DAYS);
}
/** The newest lines that `has` lets through, in pieces: a day may hold 200 MB, and this service also sends emails on time. Taken apart only then: most lines are other people's. */
async function linesWith(dir, kind, f, has) {
  const out = [];
  for (const name of await files(dir, kind, f)) {
    let rest = "", day = []; const take = (l) => { if (has(l)) try { const x = JSON.parse(l); if (inTime(f)(x)) day.push(x); } catch { /* being written this moment: next time */ } };
    try { for await (const piece of createReadStream(join(dir, name), { encoding: "utf8", highWaterMark: 262144 })) { const l = (rest + piece).split("\n"); rest = l.pop(); l.forEach(take); if (day.length > 2 * MOST) day = day.slice(-MOST); } take(rest); }
    catch (e) { if (e.code !== "ENOENT") throw e; } // its 30 days were over this moment
    for (const x of day.slice(-MOST)) out.push(x); if (out.length >= MOST) break;
  }
  return out;
}
/** What the log holds of one person: { asked, statements }. null: nothing has ever been recorded. */
export async function readMine(dir, me, f = {}) {
  let any; try { any = (await readdir(dir)).some((n) => /^asked-.*\.jsonl$/.test(n)); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (!any) return null; if (!me?.key) return { asked: [], statements: [] };
  const key = JSON.stringify(me.key), asked = await linesWith(dir, "asked", f, (l) => l.includes(key)), ids = new Set(asked.filter((l) => maySeeSql(me, l)).map((l) => l.id));
  const statements = ids.size ? await linesWith(dir, "sql", f, (l) => ids.has(/"id": ?"([^"]+)"/.exec(l)?.[1])) : [];
  return { asked, statements };
}
