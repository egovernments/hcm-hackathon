// The Audit page's addresses: the page itself, the activity list, and the reader's own questions and SQL from the data service's record.
import { readFile } from "node:fs/promises";
import { POLICY_FILE } from "../../../platform/access/lib/policy.mjs";
import { SETTINGS } from "../config.mjs";
import * as P from "../policy.mjs";
import { closedNames, queriesFor, readMine, sqlFor, sqlOpen } from "./log.mjs";

/** Who is asking, as the record names people. Only somebody signed in has a name there; a demo role is nobody's own. */
export const today = (me, { demo = false, sqlFor: roles = [] } = {}) => me?.signedIn && me.username ? { key: `${me.tenant}.${me.username}`, account: me.id.slice(me.tenant.length + 1), tenant: me.tenant, role: me.role, demo, sql: roles.includes(me.role), places: me.area && me.area !== "*" ? [me.area.replaceAll("|", "/")] : [] } : null;
const pick = (q) => Object.fromEntries(["from", "to", "outcome", "id", "programs"].map((k) => [k, q.get(k) || undefined]));

/** The page as build.mjs writes it: in the reports app at /share/audit.html. It names its own parts without a folder, so it also works where a web server puts the four files. */
const PAGE = { "audit.html": "text/html; charset=utf-8", "audit.css": "text/css; charset=utf-8", "audit.js": "text/javascript; charset=utf-8", "audit-tabs.js": "text/javascript; charset=utf-8" };

export function auditRoutes(on, { store, lens, cfg }) {
  const { auditLog: dir, auditDemo, auditSql } = { ...SETTINGS, ...Object.fromEntries(Object.entries(cfg).filter(([, v]) => v !== undefined)) }, as = { demo: auditDemo === true, sqlFor: auditSql };
  for (const [name, type] of Object.entries(PAGE)) on("GET", `/${name.replace(".", "\\.")}`, async () => ({ page: true, file: await readFile(new URL(name, import.meta.url)), name, type, notes: [] }));
  /** The reader's own words for measures and splits. Without them the page shows the keys. */
  const labels = async (me) => { try { const { measures, dimensions } = await lens.as(me).meta(); return Object.fromEntries([...measures.values(), ...dimensions.values()].map((x) => [x.key, x.label])); } catch { return {}; } };
  on("GET", "/audit", (me, _, __, q) => ({ entries: store.readAudit(me, Object.fromEntries(q)), sees: P.can(me, "audit.all") ? "everyone" : me.role === "state" ? "people in your state" : "you, and your reports" }));
  on("GET", "/audit/queries", async (who, _, __, q) => {
    const me = today(who, as), f = pick(q), log = await readMine(dir, me, f);
    if (!log) return { recorded: false, entries: [], more: false, programs: 0, names: {} };
    const j = queriesFor(me, log.asked, f), ids = new Set(log.statements.map((s) => s.id));
    return { recorded: true, ...j, entries: j.entries.map((l) => ({ ...l, sql: ids.has(l.id) })), names: await labels(who) };
  });
  on("GET", "/audit/sql", async (who, _, __, q) => {
    const me = today(who, as), f = pick(q), log = await readMine(dir, me, f);
    if (!log) return { recorded: false, open: sqlOpen(me), entries: [], more: false };
    return { recorded: true, ...sqlFor(me, log.asked, log.statements, closedNames(await readFile(POLICY_FILE, "utf8")), f) };
  });
}
