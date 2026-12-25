// A safe copy of the databases the live services read, in a folder outside git, and back.   node safe.mjs save FOLDER | check FOLDER | restore FOLDER [--as SUFFIX]
// save: every table of `campaign`, `reporting` and `uploads` with its definition, its rows and its count. It only reads, and can run while people work.
// restore: builds each table aside, counts it, and only then puts it in place, so readers never see half. With --as _x it fills campaign_x and so on, and leaves the live ones alone.
// Rights aren't in it. For people: ../access/access apply --tool clickhouse. For the data service: reporting.mjs makes its accounts.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { ch, rows as once, url } from "./ch.mjs";

const [what, folder] = process.argv.slice(2), as = process.argv.includes("--as") ? process.argv[process.argv.indexOf("--as") + 1] : "", DBS = ["campaign", "reporting", "uploads"], q = (x) => `\`${x}\``;
if (!["save", "check", "restore"].includes(what) || !folder || !/^(_[a-z]+)?$/.test(as)) { console.error("node safe.mjs save FOLDER | check FOLDER | restore FOLDER [--as _name]"); process.exit(2); }
/** Reading may be asked again: ClickHouse closes a connection that rested for a few seconds, and the next question then finds it shut. */
const again = async (f) => { for (let n = 1; ; n++) try { return await f(); } catch (e) { if (n === 4 || e.message !== "fetch failed") throw e; } }, rows = (sql) => again(() => once(sql)), pack = promisify(gzip), unpack = promisify(gunzip);
const list = join(folder, "clickhouse.json"), sha = (b) => createHash("sha256").update(b).digest("hex"), count = async (db, t) => Number((await rows(`SELECT count() FROM ${q(db)}.${q(t)}`)).data[0][0]);
/** The rows as ClickHouse's own format, unchanged. */
async function read(db, t) { const { user, password } = await admin(); const r = await fetch(`${url}/?default_format=Native`, { method: "POST", body: `SELECT * FROM ${q(db)}.${q(t)}`, headers: { "X-ClickHouse-User": user, "X-ClickHouse-Key": password } }); if (!r.ok) throw new Error(`${db}.${t}: ${(await r.text()).slice(0, 200)}`); return Buffer.from(await r.arrayBuffer()); }
const admin = async () => { const get = (f) => Object.fromEntries(readFileSync(new URL(f, import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])); return { user: get(".env").CH_ADMIN_USER, password: get(".env.admin").CH_ADMIN_PASSWORD }; };

if (what === "save") {
  if (existsSync(list)) throw new Error("There is a safe copy in this folder already."); mkdirSync(folder, { recursive: true, mode: 0o700 }); const out = [];
  for (const db of DBS) for (const [t] of (await rows(`SELECT name FROM system.tables WHERE database = '${db}' ORDER BY name`)).data) {
    const n = await count(db, t), data = await pack(await again(() => read(db, t)), { level: 3 }), file = `${db}.${t}.native.gz`; writeFileSync(join(folder, file), data, { mode: 0o600 });
    out.push({ db, table: t, rows: n, file, sha256: sha(data), create: (await rows(`SHOW CREATE TABLE ${q(db)}.${q(t)}`)).data[0][0] });
  }
  writeFileSync(list, JSON.stringify({ at: new Date().toISOString(), from: url, tables: out }, null, 1), { mode: 0o600 }); console.log(`${out.length} tables, ${out.reduce((a, x) => a + x.rows, 0).toLocaleString("en")} rows are safe in ${folder}`);
} else {
  const { tables } = JSON.parse(readFileSync(list, "utf8")); let bad = 0;
  if (what === "restore") for (const t of tables) { // nothing is touched before every file is known to be whole
    if (sha(readFileSync(join(folder, t.file))) !== t.sha256) throw new Error(`${t.file} is damaged. Nothing was changed.`);
  }
  for (const t of tables) {
    const db = t.db + as;
    if (what === "restore") {
      const next = `${t.table}__safe`; await ch(`CREATE DATABASE IF NOT EXISTS ${q(db)}`); await ch(`DROP TABLE IF EXISTS ${q(db)}.${q(next)}`);
      const head = `CREATE TABLE ${t.db}.${t.table}`, plain = t.create.replaceAll("`", ""); if (!plain.startsWith(head)) throw new Error(`${t.db}.${t.table}: its definition looks different than expected. Nothing of it was changed.`);
      await ch(t.create.replace(/^CREATE TABLE \S+/, `CREATE TABLE ${q(db)}.${q(next)}`)); if (t.rows) await rows("SELECT 1").then(() => {}); if (t.rows) await ch(Buffer.concat([Buffer.from(`INSERT INTO ${q(db)}.${q(next)} FORMAT Native\n`), await unpack(readFileSync(join(folder, t.file)))]));
      const got = await count(db, next); if (got !== t.rows) throw new Error(`${db}.${t.table}: ${got} rows, not ${t.rows}. The table in use is unchanged.`);
      await ch(`CREATE TABLE IF NOT EXISTS ${q(db)}.${q(t.table)} AS ${q(db)}.${q(next)}`); await ch(`EXCHANGE TABLES ${q(db)}.${q(next)} AND ${q(db)}.${q(t.table)}`); await ch(`DROP TABLE ${q(db)}.${q(next)}`);
    }
    const now = await count(db, t.table).catch(() => null); if (now !== t.rows) { bad++; console.log(`${db}.${t.table}: ${now ?? "missing"}, the safe copy has ${t.rows}`); }
  }
  console.log(bad ? `${bad} of ${tables.length} tables differ` : `All ${tables.length} tables have the rows of the safe copy`); process.exit(bad ? 1 : 0);
}
