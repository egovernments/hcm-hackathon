// lenspack: writes the access rules for one server per tenant, and a second small pack for partners built on the partner table.
// lenspack signs nobody in here: a gateway that checked the Keycloak token sends the person's role and places with a shared secret.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { parse, stringify } from "yaml";
import { low, partnerCounts } from "./compile.mjs";
import { partnerRows } from "./partner.mjs";
import { DATA_FILE } from "./source.mjs";
import { EARLIER, allCampaigns, ROOT, resolve, roleRules, setting } from "./policy.mjs";

const APP = join(ROOT, "../../app"), LEVELS = { all: [], state: ["state"], lga: ["state", "lga"], ward: ["state", "lga", "ward"], facility: ["state", "lga", "ward", "facility"] };
export const PACK_FILE = process.env.HCM_PACK_FILE ?? join(APP, "packs/campaign/pack.yaml");
export const outDir = (tenant) => join(ROOT, "compiled/lenspack", low(tenant));

/** The headers a gateway must set for a person. Null: refuse them, don't forward. */
export function headersFor(P, claims, { now } = {}) {
  const w = resolve(P, claims, { now });
  if (!w.ok || w.version === "none") return null;
  // lenspack compares one place at a time, so a person with several places can't be sent on: that would mix their places.
  if (w.places !== "all" && w.places.length !== 1) return null;
  const h = { "x-hcm-user": encodeURIComponent(`${w.tenant}.${w.username}`), "x-hcm-roles": w.role, "x-hcm-tenant": w.tenant, "x-hcm-campaigns": [...w.campaigns, ...(allCampaigns(P, w) ? EARLIER : [])].join(",") };
  if (w.places !== "all") for (const [k, v] of Object.entries(w.places[0])) h[`x-hcm-${k}`] = v;
  return h;
}
/** The copy that the data servers read. Rows are stored in the order they were made, and a list without an order comes back like that: so they are shuffled,
 *  with a word that is never kept. And "how many in the same minute" counts only visits whose time is shown: else it would tell that one is missing. */
export async function shuffled(P, source, target) {
  copyFileSync(source, target); const i = await DuckDBInstance.create(target, { memory_limit: "700MB", threads: "2" }), k = await i.connect(), named = namedSql(P), word = randomBytes(16).toString("hex");
  try { const has = new Set((await k.runAndReadAll("SELECT table_name || '.' || column_name AS c FROM information_schema.columns")).getRowObjectsJson().map((r) => r.c));
    for (const t of P.data.columns.visit_tables) { if (!has.has(`${t}.id`)) continue; const count = t === "fact_task" && has.has("fact_task.busiest_minute"), by = "PARTITION BY distributor, date ORDER BY clientcreatedtime RANGE BETWEEN";
      await k.run(count ? `CREATE OR REPLACE TABLE fact_task AS WITH shown AS (SELECT id, clientcreatedtime, distributor, date, count(*) OVER (${by} CURRENT ROW AND 59999 FOLLOWING) AS n FROM fact_task WHERE ${named} AND busiest_minute IS NOT NULL), most AS (SELECT id, max(n) OVER (${by} 59999 PRECEDING AND CURRENT ROW) AS m FROM shown) SELECT t.* REPLACE (CAST(most.m AS BIGINT) AS busiest_minute) FROM fact_task t LEFT JOIN most USING (id) ORDER BY md5(id || '${word}')` : `CREATE OR REPLACE TABLE ${t} AS SELECT * FROM ${t} ORDER BY md5(id || '${word}')`); }
  } finally { k.closeSync(); i.closeSync(); }
}
const namedSql = (P) => `outcome IN (${P.data.single_visits.shown_with_time.map((x) => `'${x.replaceAll("'", "''")}'`).join(", ")})`;
/** One visit in the pack: its exact time only beside a result that is named in the policy. Written into the definitions, so no question can go round it. */
export function dayOnly(P, pack) {
  const v = P.data.single_visits, q = (x) => `'${String(x).replaceAll("'", "''")}'`, named = namedSql(P), dims = pack.dimensions;
  for (const e of Object.values(pack.entities)) if (e.time && P.data.columns.visit_tables.includes(e.source)) e.time = { field: "date", type: "date" }; // time windows and buckets are whole days
  const visits = Object.keys(pack.entities).filter((k) => pack.entities[k].source === "fact_task"), set = (field, sql, more = {}) => { for (const d of dims) if (visits.includes(d.entity) && d.field === field) { delete d.field; d.sql = sql; Object.assign(d, more); } };
  set("visit_time", `CASE WHEN ${named} THEN visit_time ELSE CAST(date AS VARCHAR) || ${q(v.day_says)} END`); set("busiest_minute", `CASE WHEN ${named} THEN busiest_minute END`); set("capture_hour", `CASE WHEN ${named} THEN capture_hour ELSE ${q(v.hour_says)} END`);
  for (const d of dims) if (visits.includes(d.entity) && ["visit_near_5", "visit_at_spot", "visit_location"].includes(d.key)) { d.sql = `CASE WHEN ${named} THEN (${d.sql ?? d.field}) END`; delete d.field; } // the next visit of the same home is a minute or two away
  // The clock times of fast entries count hidden visits too, so they stay away while the policy closes the column; the reports that list them keep their column.
  if (P.data.columns.nobody.includes("fast_at")) for (const d of dims) if (d.field === "fast_at") { const says = `CASE WHEN fast_times > 0 THEN ${q(v.hour_says)} END`; delete d.field; d.sql = says; for (const x of Object.values(d.also ?? {})) if (x.field === "fast_at") { delete x.field; x.sql = says; } }
  const registered = dims.find((d) => d.key === "registered"); if (registered) registered.sql = { postgres: "date_trunc('day', to_timestamp(createdtime / 1000.0) AT TIME ZONE 'UTC')", duckdb: "date_trunc('day', epoch_ms(createdtime))" };
  const outcome = dims.find((d) => d.key === "outcome" && visits.includes(d.entity)); if (!outcome) return;
  const mine = { key: "visit_result", entity: outcome.entity, sql: `CASE WHEN ${named} THEN outcome ELSE ${q(v.others_say)} END`, label: outcome.label ?? "Visit result", type: "enum", hint: `For lists of single visits: ${v.shown_with_time.join(", ")}, or "${v.others_say}", which is shown with the day only.` }, i = dims.findIndex((d) => d.key === "visit_result");
  if (i < 0) dims.push(mine); else dims[i] = mine;
}
export function compileLenspack(P, tenant, { port = 8519, host = "127.0.0.1", dir = outDir(tenant) } = {}) {
  const rules = [], T = P.data.tenants[tenant], notes = [], pack = parse(readFileSync(PACK_FILE, "utf8")), _ = dayOnly(P, pack), have = new Set([...pack.measures, ...pack.dimensions].map((x) => x.key));
  const attributes = (r) => ["tenant", "campaigns", ...LEVELS[r.covers]];
  const scope = (r) => [{ dimension: "campaign", op: "in", value: "{attribute:campaigns}" }, ...LEVELS[r.covers].map((l) => ({ dimension: l, op: "eq", value: `{attribute:${l}}` }))];
  const known = new Set(Object.values(P.data.measures).concat(Object.values(P.data.splits)).flatMap((g) => g.keys)), stray = [...have].filter((k) => !known.has(k));
  let partner = null; const makers = []; // who may share with partners reads the same small pack, for their own places: a partner version then leaves out what the partner's own answers leave out
  for (const role of Object.keys(P.data.roles)) {
    const r = roleRules(P, tenant, role);
    if (r.version === "none") continue;
    const match = { role, attribute: Object.fromEntries([["tenant", tenant]]) };
    if (r.version === "partner") { partner = { match, scope: scope(r) }; continue; }
    if (r.actions.share_with_partners.ok) makers.push({ match, locations: false, scope: scope(r) });
    const hide = [...Object.entries(r.measures), ...Object.entries(r.splits)].filter(([k, x]) => x.how === "never" && have.has(k)).map(([k]) => k).concat(stray);
    rules.push({ match, ...(hide.length ? { hide } : {}), locations: true, scope: scope(r) });
  }
  if (stray.length) notes.push(`Hidden from everyone, because the policy doesn't list ${stray.length === 1 ? "it" : "them"}: ${stray.join(", ")}`);
  const now = "2026-09-01T00:00:00Z", at = (f) => join(dir, f);
  const config = {
    sources: { hcm: { url: `duckdb:${at("data.duckdb")}` }, partners: { url: `duckdb:${at("partner.duckdb")}` } },
    packs: [
      { pack: at("pack.yaml"), source: "hcm", boards: at("boards"), now, tenant: T.rows, access: rules },
      ...(partner ? [{ pack: at("partner-pack.yaml"), source: "partners", boards: at("boards-partner"), now, tenant: T.rows, access: [{ ...partner, locations: false }, ...makers] }] : []),
    ],
    store: { kind: "memory" }, state: at("state"), audit: at("state/audit.jsonl"), export: true, queries: true,
    auth: { kind: "proxy", secret: "env:LENSPACK_PROXY_SECRET", secretHeader: "x-hcm-gateway", userHeader: "x-hcm-user", rolesHeader: "x-hcm-roles", attributeHeaders: { tenant: "x-hcm-tenant", campaigns: "x-hcm-campaigns", state: "x-hcm-state", lga: "x-hcm-lga", ward: "x-hcm-ward", facility: "x-hcm-facility" } },
    host, port,
  };
  // Every rule limits by campaign, so an earlier campaign needs its own name there: only people who work on every campaign are sent with it.
  for (const [k, e] of Object.entries(pack.entities)) if (e.source === "fact_past_day") { const c = pack.dimensions.find((x) => x.key === "campaign"); c.also = { ...c.also, [k]: { field: "past_campaign" } }; }
  // Only health facilities keep their position: one average pin each. For homes and visits the pack says there is none, so no query can ask.
  for (const e of Object.values(pack.entities)) if (e.geo && !P.data.columns.facility_positions_in.includes(e.source)) delete e.geo;
  return { config, pack, partnerPack: partner && partnerPack(P, tenant, pack), notes, attributes };
}
/** Counts that only bed nets have. For malaria medicine they are empty, never "0 nets given out", as in the campaign pack. */
const NETS_ONLY = new Set(["nets", "target_nets", "target_people", "target_households", "people_covered", "cov_nets", "cov_people", "cov_households"]);
/** A small pack over the partner table. A total that would leave out a hidden count shows as empty, not as a smaller number. */
function partnerPack(P, tenant, pack) {
  // The words come from the campaign pack, so a new name there is the new name here. A rate that the campaign pack no longer has is left out here too.
  const labelOf = (k) => pack.measures.find((m) => m.key === k)?.label;
  const r = roleRules(P, tenant, "partner"), counts = partnerCounts(P, tenant, r), key = (c) => (c === "nets" ? "nets_distributed" : c), label = (c) => c.startsWith("cov_") ? `${key(c.slice(4)).replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase())}, facilities with a target` : key(c).replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase());
  const rate = (k, a, b) => counts.includes(a) && counts.includes(b) && labelOf(k) ? [{ key: k, entity: "totals", derived: `${key(a)} / ${key(b)}`, label: labelOf(k), format: "percent" }] : [];
  return {
    pack: "campaign_partner", version: 1, description: "Made-up data. Totals for partners, by campaign, cycle and district. An empty number means it was left out: somewhere in that state it was under 10 or rested on one health facility.",
    entities: { totals: { source: P.data.partner_table.name, grain: "one row per campaign, cycle and LGA", tenant: "tenantid" } },
    dimensions: P.data.partner_table.by.map((k) => ({ key: k, entity: "totals", field: k, label: ({ campaign_type: "Campaign type", ...P.data.place_names })[k] ?? label(k) })),
    measures: [...counts.flatMap((c) => [
      { key: `${key(c)}_part`, entity: "totals", agg: "sum", field: c, ...(NETS_ONLY.has(c) ? { filter: "campaign_type = 'ITN'" } : {}), label: `${label(c)}, only the parts shown (helper)` },
      { key: `${key(c)}_left_out`, entity: "totals", agg: "max", sql: `CASE WHEN ${c} IS NULL THEN 1 ELSE 0 END`, label: `${label(c)}: 1 if something was left out (helper)` },
      { key: key(c), entity: "totals", derived: `${key(c)}_part / (1 - ${key(c)}_left_out)`, label: label(c) },
    ]), ...rate("target_achievement", "cov_treated", "target"), ...rate("treatment_coverage", "treated", "records"), ...rate("population_coverage", "cov_records", "target"), ...rate("net_coverage", "cov_nets", "target_nets"), ...rate("household_coverage", "cov_households", "target_households"), ...rate("people_coverage", "cov_people", "target_people")],
  };
}
/** Writes the files. With `data`, also copies the campaign data and builds the partner file beside them. */
export async function writeLenspack(P, tenant, { data = true, dir = outDir(tenant), source = DATA_FILE, ...o } = {}) {
  const c = compileLenspack(P, tenant, { ...o, dir });
  for (const d of ["", "boards", "boards-partner", "state"]) mkdirSync(join(dir, d), { recursive: true });
  const head = "# Made by ./access apply from policy.yaml. Don't edit: change the policy instead.\n";
  writeFileSync(join(dir, "lenspack.yaml"), head + stringify(c.config, { lineWidth: 160 }));
  writeFileSync(join(dir, "pack.yaml"), head + stringify(c.pack, { lineWidth: 0 }));
  if (c.partnerPack) writeFileSync(join(dir, "partner-pack.yaml"), head + stringify(c.partnerPack, { lineWidth: 160 }));
  if (data) {
    copyFileSync(source, join(dir, "data.duckdb"));
    const f = join(dir, "partner.duckdb"), t = P.data.partner_table; if (existsSync(f)) (await import("node:fs")).rmSync(f);
    const db = await DuckDBInstance.create(join(dir, "data.duckdb"), { access_mode: "READ_ONLY" }), k = await db.connect(), rows = await partnerRows(P, tenant, P.data.tenants[tenant].rows, setting(P, tenant, "partner_smallest_count").value, async (s) => (await k.runAndReadAll(s)).getRowObjectsJson());
    k.closeSync(); db.closeSync();
    const out = await DuckDBInstance.create(f), w = await out.connect(), v = (x) => x === null ? "NULL" : typeof x === "number" ? x : `'${String(x).replaceAll("'", "''")}'`;
    await w.run(`CREATE TABLE ${t.name} (tenantid VARCHAR, ${t.by.map((b) => `${b} VARCHAR`).join(", ")}, ${t.counts.map((b) => `${b} BIGINT`).join(", ")})`);
    if (rows.rows.length) await w.run(`INSERT INTO ${t.name} VALUES ${rows.rows.map((r) => `(${v(P.data.tenants[tenant].rows)}, ${[...t.by, ...t.counts].map((b) => v(r[b])).join(", ")})`).join(", ")}`);
    w.closeSync(); out.closeSync();
  }
  return c;
}
export function lenspackTool(P) {
  const files = (tenant) => { const c = compileLenspack(P, tenant); return { c, text: [stringify(c.config, { lineWidth: 160 }), c.partnerPack ? stringify(c.partnerPack, { lineWidth: 160 }) : "", stringify(c.pack, { lineWidth: 0 })] }; };
  const read = (f) => existsSync(f) ? readFileSync(f, "utf8").split("\n").slice(1).join("\n") : null;
  return {
    key: "lenspack", label: "lenspack",
    async plan() {
      const changes = [], notes = ["8535 uses these rules. The older data service, 8510, still answers anyone: callers are being moved off it."];
      for (const tenant of Object.keys(P.data.tenants)) {
        const { c, text } = files(tenant), had = [read(join(outDir(tenant), "lenspack.yaml")), read(join(outDir(tenant), "partner-pack.yaml")) ?? "", read(join(outDir(tenant), "pack.yaml"))];
        if (tenant === Object.keys(P.data.tenants)[0]) notes.push(...c.notes);
        if (had[0] === null) changes.push({ do: "add", kind: "file", id: `rules:${tenant}`, tenant, plain: `The data service gets its access rules for ${tenant}` });
        else {
          const a = parse(had[0]), b = c.config, by = (x) => new Map(x.packs.flatMap((p, i) => p.access.map((r) => [i ? `${r.match.role}, as a partner sees it` : r.match.role, r]))), A = by(a), B = by(b);
          for (const [role, r] of B) { const o = A.get(role), l = `${P.data.roles[role.split(",")[0]].label}`, as = role.includes(",") ? " (as a partner sees it)" : ""; if (JSON.stringify(o) === JSON.stringify(r)) continue; const more = (o?.hide ?? []).filter((k) => !(r.hide ?? []).includes(k)), less = (r.hide ?? []).filter((k) => !(o?.hide ?? []).includes(k)); changes.push({ do: o ? "change" : "add", kind: "file", id: `rules:${tenant}:${role}`, tenant, plain: `${l}s of ${tenant}${as}: ${[more.length && `can now use ${more.join(", ")}`, less.length && `can no longer use ${less.join(", ")}`].filter(Boolean).join("; ") || "their rows or places change"}` }); }
          for (const role of A.keys()) if (!B.has(role)) changes.push({ do: "remove", kind: "file", id: `rules:${tenant}:${role}`, tenant, plain: `${role} loses all access in ${tenant}` });
          if (!changes.some((x) => x.tenant === tenant) && (had[0] !== text[0] || had[1] !== text[1] || had[2] !== text[2])) changes.push({ do: "change", kind: "file", id: `rules:${tenant}`, tenant, plain: `The rule files of ${tenant} differ from the policy, or were edited by hand` });
        }
      }
      return { tool: "lenspack", changes, notes, total: Object.keys(P.data.tenants).length * Object.values(P.data.roles).filter((r) => r.version !== "none").length };
    },
    async apply(changes) { for (const t of new Set(changes.map((c) => c.tenant))) await writeLenspack(P, t, { data: false }); },
  };
}
export const gatewaySecret = (s) => createHash("sha256").update(s).digest("hex");
