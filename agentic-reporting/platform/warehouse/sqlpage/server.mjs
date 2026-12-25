// The browser SQL page (8525).
// Every query runs in ClickHouse as the person's own user, with their own Keycloak token as the password. This page holds no database password.
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { browser, person, Refused } from "../../storage/lib/signin.mjs";
import { audit, body, files, json, serve } from "../../storage/lib/web.mjs";
import { opened } from "../../storage/lib/opened.mjs";
import { ch, url as CH } from "../ch.mjs";
import { AUDIENCES, chUser } from "./names.mjs";

const PORT = Number(process.env.PORT ?? 8525), SELF = process.env.SQL_URL ?? `http://127.0.0.1:${PORT}`, here = import.meta.dirname, log = audit(join(here, "../state/audit.jsonl")), note = opened(join(here, "../state")); // log: the queries, for the administrator. note: who asked, without the text
export const MAX = { rows: 5000, seconds: 20, length: 20_000 };
const signIn = browser({ client: "sql", baseUrl: SELF, audience: AUDIENCES });

/** Runs one statement as the person. ClickHouse checks the token again itself. */
export async function run({ person: p, token }, sql, { signal } = {}) {
  const id = randomUUID(), t0 = performance.now();
  const text = await ch(sql, { as: { user: chUser(p), password: token }, format: "JSONCompact", signal, settings: { query_id: id, max_execution_time: String(MAX.seconds), max_result_rows: String(MAX.rows + 1), result_overflow_mode: "break", cancel_http_readonly_queries_on_client_close: "1",
    output_format_json_quote_64bit_integers: "1", output_format_json_quote_denormals: "1", database: "campaign", prefer_column_name_to_alias: "1" } }); // the last one: "sum(x) AS x" means what people expect
  let r; try { r = JSON.parse(text); } catch {}
  if (!r?.meta) throw new Refused(400, "Leave out FORMAT: this page shows the answer as a table.");
  return { columns: r.meta, rows: r.data.slice(0, MAX.rows), more: r.data.length > MAX.rows, ms: Math.round(performance.now() - t0), read: r.statistics, id };
}
/** ClickHouse's errors, in plain words where the usual ones are concerned. */
function plain(e) {
  const m = e.message.replace(/^Code: \d+\. DB::Exception: /, "").replace(/ \(version [^)]*\)+/, "").replace(/`?hcm_[a-z0-9_]+`?: /, "");
  const say = { 516: "ClickHouse has no sign-in for you. Only roles that may write SQL have one.", 194: "ClickHouse has no sign-in for you. Only roles that may write SQL have one.", 497: "You don't have access to that table or column, or to that command.", 164: "This page is read only.",
    159: `That took longer than ${MAX.seconds} seconds, so it was stopped. Ask for fewer days or places.`, 241: "That needed too much memory, so it was stopped. Group by fewer things, or ask for one state.", 62: "ClickHouse can't read this SQL.", 60: "There is no table with that name, or you can't see it.", 47: "There is no column with that name.", 202: "You have too many queries running. Wait for one to finish." }[e.code];
  return Object.assign(new Refused(e.code === 516 || e.code === 194 ? 403 : 400, say ?? m, String(e.code)), { detail: m });
}
const need = async (req) => { const s = await signIn.current(req); if (!s) throw new Refused(401, "Sign in first."); return { ...s, who: person(s.person) }; };
const maySql = (who) => { if (!who.actions.run_sql.ok) throw new Refused(403, `Writing SQL is not open to ${who.label.toLowerCase()}s.`, "NO_SQL"); };

const handler = async (req, res, url) => {
  const p = url.pathname, m = req.method;
  if (p === "/health") { const ok = await fetch(`${CH}/ping`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false); return json(res, ok ? 200 : 503, { ok, clickhouse: ok }); }
  if (p.startsWith("/auth/") && await signIn.handle(req, res)) return;
  if (p === "/api/me") {
    const s = await signIn.current(req);
    if (!s) return json(res, 200, { signedIn: false, tenants: signIn.tenants });
    let who; try { who = person(s.person); } catch (e) { return json(res, 200, { signedIn: true, name: s.person.name, sql: false, why: e.message }); }
    return json(res, 200, { signedIn: true, name: who.name, role: who.label, tenant: who.tenantLabel, sql: who.actions.run_sql.ok, why: who.actions.run_sql.ok ? null : `Writing SQL is not open to ${who.label.toLowerCase()}s.`,
      places: who.places === "all" ? null : who.places.map((x) => Object.values(x).join(" / ")), runsAs: chUser(s.person), max: MAX });
  }
  if (p === "/api/tables" && m === "GET") {
    const s = await need(req); maySql(s.who);
    try { const r = await run(s, "SELECT c.table, t.comment, c.name, c.type, c.comment FROM system.columns c JOIN system.tables t ON t.database = c.database AND t.name = c.table WHERE c.database = 'campaign' ORDER BY c.table, c.position");
      const out = {}; for (const [t, tc, n, ty, cc] of r.rows) (out[t] ??= { name: t, about: tc.startsWith("hcm:") ? "" : tc, columns: [] }).columns.push({ name: n, type: ty.replace(/LowCardinality\((.*)\)$/, "$1").replace(/Nullable\((.*)\)$/, "$1"), about: cc });
      return json(res, 200, { tables: Object.values(out) });
    } catch (e) { throw e.code ? plain(e) : e; }
  }
  if (p === "/api/run" && m === "POST") {
    const s = await need(req); try { maySql(s.who); } catch (e) { note(s.who.id, "sql", "", true); throw e; }
    const { sql } = await body(req);
    if (typeof sql !== "string" || !sql.trim()) throw new Refused(400, "Write a query first.");
    if (sql.length > MAX.length) throw new Refused(413, "That query is too long.");
    const gone = new AbortController(); res.on("close", () => gone.abort());
    try {
      const r = await run(s, sql, { signal: gone.signal });
      note(s.who.id, "sql", r.id); log({ what: "query", user: chUser(s.person), id: r.id, sql, ms: r.ms, rows: r.rows.length });
      return json(res, 200, r);
    } catch (e) {
      if (gone.signal.aborted) return log({ what: "query stopped by the reader", user: chUser(s.person), sql });
      log({ what: "query failed", user: chUser(s.person), sql, code: e.code });
      const x = typeof e.code === "number" && e.code ? plain(e) : e;
      if (x instanceof Refused) return json(res, x.status, { error: { code: x.code, message: x.message, detail: x.detail } });
      throw x;
    }
  }
  if (m === "GET" && files(res, [["/shared/", join(here, "../../../ui/shared/")], ["/", join(here, "web/")]], p)) return;
  json(res, 404, { error: { message: "Nothing here." } });
};
if (process.argv[1] === import.meta.filename) serve({ port: PORT, handler, csp: "default-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
