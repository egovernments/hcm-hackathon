// Campaign data -> Parquet in SeaweedFS, with a manifest.   node export.mjs [file.duckdb]     (about half a minute)
// Reads a private copy, so the live file is never locked. Layout, one file per state, table, campaign and cycle:
//   datasets/<tenant rows>/internal/<state>/<table>/part_campaign=<code>/part_cycle=<code>/data-<mark>.parquet
// A state's file holds only columns that somebody who may download it gets (platform/access). <mark> stands for that list of columns.
// When that leaves something out, a second set with every column goes to <tenant rows>/warehouse/<table>/…, for ClickHouse to load from.
// No policy folder covers warehouse/, so no person can get a link to it.
// `part_` keeps the folder names from clashing with the file's own `campaign` and `cycle` columns.
import { copyFileSync, createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { open, id, lit } from "./lib/duck.mjs";
import { put, list, remove, head } from "./lib/s3.mjs";
import { loadPolicy } from "../access/lib/policy.mjs";
import { columnsMark, fileColumns } from "./lib/decide.mjs";
import yaml from "yaml";

const root = join(import.meta.dirname, "../.."), src = process.argv[2] ?? join(root, "app/data/reporting.duckdb"), t0 = Date.now(), word = randomBytes(24).toString("hex");
if (existsSync(src + ".wal")) throw new Error("The data file is being written (it has a .wal). Try again when the build has finished.");
const work = mkdtempSync(join(tmpdir(), "hack-export-")), say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${s}`);
const sha = async (f) => { const h = createHash("sha256"); for await (const b of createReadStream(f)) h.update(b); return h.digest("hex"); };
export const slug = (s) => String(s).replace(/[^\p{L}\p{N}.-]+/gu, "-");
try {
  const copy = join(work, "in.duckdb"); copyFileSync(src, copy);
  const P = loadPolicy(), nobody = new Set(P.data.columns.nobody), words = JSON.parse(readFileSync(new URL("descriptions.json", import.meta.url)));
  const pack = yaml.parse(readFileSync(join(root, "app/packs/campaign/pack.yaml"), "utf8")), grain = Object.fromEntries(Object.values(pack.entities).map((e) => [e.source, e.grain]));
  const db = await open(copy, { memory: "2GB", threads: 6 });
  const info = (await db.rows("SELECT title, note, as_of::VARCHAR AS as_of FROM dataset_info"))[0];
  const tables = [], missing = new Set(), wrote = new Set();
  for (const [table, t] of Object.entries(P.data.tables)) {
    const cols = (await db.rows(`DESCRIBE ${id(table)}`)).filter((c) => !nobody.has(c.column_name));
    if (!cols.length) continue;
    const has = (c) => cols.some((x) => x.column_name === c), name = has("campaign") ? "campaign" : "past_campaign", camp = has("campaignid") ? "campaignid" : name, // an earlier campaign has a name of its own, so nobody mistakes its rows for this year's
       cyc = has("cycleid") ? "cycleid" : has("cycle") ? "cycle" : null;
    // DuckDB would write a HUGEINT as a decimal number (DOUBLE), so whole numbers stay whole
    const pick = (list) => list.map((c) => c.column_type === "HUGEINT" ? `CAST(${id(c.column_name)} AS BIGINT) AS ${id(c.column_name)}` : id(c.column_name)).join(", ");
    // Visits: the ids are numbered in the order of the visits, and the time is closed. So within a day the rows are mixed, by a random word that is not kept.
    const mixed = !!P.data.columns.visit_tables?.includes(table), sort = [...["lga", "ward", "facility", "date", ...(mixed ? [] : ["id"])].filter(has).map(id), ...(mixed ? [`md5(${lit(word)} || ${id("id")})`] : [])].join(", ");
    const parts = await db.rows(`SELECT tenantid, state, ${id(camp)} AS campaign, ${cyc ? id(cyc) : "'all'"} AS cycle, any_value(${id(name)}) AS campaign_name, count(*) AS rows FROM ${id(table)} GROUP BY ALL ORDER BY ALL`);
    const files = [], full = [], names = cols.map((c) => c.column_name), cut = {};
    for (const p of parts) {
      const where = [`tenantid = ${lit(p.tenantid)}`, `state IS NOT DISTINCT FROM ${p.state === null ? "NULL" : lit(p.state)}`, `${id(camp)} IS NOT DISTINCT FROM ${p.campaign === null ? "NULL" : lit(p.campaign)}`];
      if (cyc) where.push(`${id(cyc)} IS NOT DISTINCT FROM ${p.cycle === null ? "NULL" : lit(p.cycle)}`);
      const write = async (folder, list) => {
        const f = join(work, "out.parquet"), use = cols.filter((c) => list.includes(c.column_name));
        // Sorted by place then date, so a reader who wants one LGA skips most row groups. Zstandard is about half the size of Snappy.
        await db.run(`COPY (SELECT ${pick(use)} FROM ${id(table)} WHERE ${where.join(" AND ")} ORDER BY ${sort}) TO ${lit(f)} (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 20480, KV_METADATA {title: ${lit(t.label)}, note: ${lit(info.note)}})`);
        const g = (await db.rows(`SELECT num_row_groups AS n, num_rows AS rows FROM parquet_file_metadata(${lit(f)})`))[0];
        if (g.rows !== p.rows) throw new Error(`${table}: wrote ${g.rows} of ${p.rows} rows`);
        const key = `${p.tenantid}/${folder}/part_campaign=${slug(p.campaign ?? "all")}/part_cycle=${slug(p.cycle ?? "all")}/data-${columnsMark(list)}.parquet`, sum = await sha(f);
        if ((await head("datasets", key))?.Metadata?.sha256 !== sum) await put("datasets", key, readFileSync(f), "application/vnd.apache.parquet", { sha256: sum });
        wrote.add(key);
        return { key, tenant: p.tenantid, state: p.state, campaign: p.campaign, campaign_name: p.campaign_name, cycle: p.cycle, rows: p.rows, bytes: statSync(f).size, sha256: sum, row_groups: g.n };
      };
      const list = cut[p.tenantid] ??= fileColumns(P, p.tenantid, table, names);
      if (list.length) files.push(await write(`internal/${p.state ?? "_national"}/${table}`, list));
      if (list.length < names.length) full.push(await write(`warehouse/${table}/${p.state ?? "_national"}`, names));
    }
    for (const c of cols) if (!words.columns[c.column_name]) missing.add(`${table}.${c.column_name}`);
    tables.push({ name: table, label: t.label, one_row_is: grain[table] ?? null, rows: parts.reduce((a, f) => a + f.rows, 0), cut, full, bytes: files.reduce((a, f) => a + f.bytes, 0), sorted_by: mixed ? "lga, ward, facility, date; mixed within a day" : sort.replaceAll('"', ""), mixed,
      columns: cols.map((c) => ({ name: c.column_name, type: c.column_type === "HUGEINT" ? "BIGINT" : c.column_type, plain: words.columns[c.column_name] ?? c.column_name.replaceAll("_", " "), ...(words.epoch_ms.includes(c.column_name) ? { unit: "milliseconds since 1970, UTC" } : {}) })), files });
  }
  db.close();
  if (missing.size) console.warn("Say what these mean in descriptions.json (exported without a description): " + [...missing].join(", "));
  for (const tenant of new Set(tables.flatMap((t) => t.files.map((f) => f.tenant)))) {
    const m = { made_up: true, rows: tenant, title: info.title, note: info.note, as_of: info.as_of, made_at: new Date().toISOString(), source_sha256: await sha(copy), left_out: { columns: [...nobody], why: "Personal details. The access policy gives them to nobody." },
      layout: "one file per state, table, campaign and cycle; sorted by place, then date; Zstandard; row groups of 20,480 rows", tables: tables.map(({ cut, full, ...t }) => { const own = (l) => l.filter((f) => f.tenant === tenant), w = own(full); return { ...t, file_columns: cut[tenant] ?? [], files: own(t.files), ...(w.length ? { warehouse_files: w } : {}) }; }) };
    await put("datasets", `${tenant}/manifest.json`, JSON.stringify(m, null, 1), "application/json");
    for (const dir of ["internal", "warehouse"]) for await (const o of list("datasets", `${tenant}/${dir}/`)) if (!wrote.has(o.Key)) { await remove("datasets", o.Key); say("removed an old file: " + o.Key); }
  }
  say(`${tables.length} tables, ${wrote.size} files, ${tables.reduce((a, t) => a + t.rows, 0).toLocaleString("en")} rows, ${(tables.reduce((a, t) => a + t.bytes, 0) / 1e6).toFixed(1)} MB`);
} finally { rmSync(work, { recursive: true, force: true }); }
