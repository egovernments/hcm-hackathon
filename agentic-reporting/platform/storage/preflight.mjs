// What a new data file would change, before it goes live. Reads a private copy and changes nothing.   node preflight.mjs FILE.duckdb
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { open, id } from "./lib/duck.mjs"; import { getText } from "./lib/s3.mjs"; import { fileColumns } from "./lib/decide.mjs"; import { loadPolicy } from "../access/lib/policy.mjs";
const src = process.argv[2] ?? join(import.meta.dirname, "../../app/data/reporting.duckdb"), dir = mkdtempSync(join(tmpdir(), "hack-preflight-")), P = loadPolicy(), words = JSON.parse(readFileSync(new URL("descriptions.json", import.meta.url)));
const TYPES = new Set([...readFileSync(new URL("../warehouse/load.mjs", import.meta.url), "utf8").match(/const TYPES = \{(.*)\};/)[1].matchAll(/"([^"]+)":|(\w+):/g)].map((m) => m[1] ?? m[2]).concat("HUGEINT"));
const STOP = ["usual", "score"], out = { missing_tables: [], tables_not_in_policy: [], new_columns: [], gone_columns: [], new_in_files_people_get: [], no_clickhouse_type: [], no_description: [], leak: [] };
try {
  copyFileSync(src, join(dir, "x.duckdb")); const db = await open(join(dir, "x.duckdb"), { readOnly: true }), m = JSON.parse(await getText("datasets", "ng.state/manifest.json"));
  const have = new Set((await db.rows("SELECT table_name AS t FROM information_schema.tables")).map((r) => r.t)), nobody = new Set(P.data.columns.nobody);
  for (const t of have) if (/^(fact|dim)_/.test(t) && !P.data.tables[t]) out.tables_not_in_policy.push(t);
  for (const t of Object.keys(P.data.tables)) {
    if (!have.has(t)) { out.missing_tables.push(t); continue; }
    const cols = (await db.rows(`DESCRIBE ${id(t)}`)).filter((c) => !nobody.has(c.column_name)), names = cols.map((c) => c.column_name), old = m.tables.find((x) => x.name === t), was = old?.columns.map((c) => c.name) ?? [];
    const files = fileColumns(P, "ng.state", t, names);
    names.filter((c) => !was.includes(c)).forEach((c) => out.new_columns.push(`${t}.${c}`)); was.filter((c) => !names.includes(c)).forEach((c) => out.gone_columns.push(`${t}.${c}`));
    files.filter((c) => !(old?.file_columns ?? []).includes(c)).forEach((c) => out.new_in_files_people_get.push(`${t}.${c}`));
    cols.filter((c) => !TYPES.has(c.column_type)).forEach((c) => out.no_clickhouse_type.push(`${t}.${c.column_name} ${c.column_type}`)); names.filter((c) => !words.columns[c]).forEach((c) => out.no_description.push(`${t}.${c}`));
    if (t === "fact_area_check") files.filter((c) => STOP.includes(c)).forEach((c) => out.leak.push(`${t}.${c}`));
  }
  // Notes that people below national do get must hold their own area's figures and nothing about the whole campaign.
  const has = async (t, c) => (await db.rows(`SELECT count(*) AS n FROM information_schema.columns WHERE table_name = '${t}' AND column_name = '${c}'`))[0].n > 0, bad = async (t, w) => Number((await db.rows(`SELECT count(*) AS n FROM ${t} WHERE ${w}`))[0].n);
  if (await has("fact_area_check", "reason_own") && await bad("fact_area_check", "reason_own <> (round(share * 100)::INTEGER || '% (' || bad::BIGINT || ' of ' || n || ')')")) out.leak.push("fact_area_check.reason_own says more than the area's own figures");
  if (await has("fact_issue", "finding_own") && await bad("fact_issue", "finding_own ILIKE '%campaign:%'")) out.leak.push("fact_issue.finding_own quotes the campaign");
  db.close();
} finally { rmSync(dir, { recursive: true, force: true }); }
for (const [k, v] of Object.entries(out)) console.log(`${k.replaceAll("_", " ")}: ${v.length ? v.join(", ") : "none"}`);
if (out.missing_tables.length || out.no_clickhouse_type.length || out.leak.length) { console.error("Stop: fix this first."); process.exit(1); }
