// ClickHouse for the reports alone: it needs no file store, its secrets stay private, and without Docker it answers on this machine only.
import assert from "node:assert/strict"; import { spawnSync } from "node:child_process"; import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { test } from "node:test"; import { createRequire } from "node:module";
function folder(work) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hack-setup-"))), at = (p) => join(root, "platform/warehouse", p);
  try { mkdirSync(at("."), { recursive: true }); mkdirSync(join(root, "platform/storage")); for (const f of ["setup.sh", "local.sh", "server"]) cpSync(join(import.meta.dirname, "..", f), at(f), { recursive: true }); work(at); } finally { rmSync(root, { recursive: true, force: true }); }
}
const run = (file, args = [], env = {}) => { const r = spawnSync("bash", [file, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } }); assert.equal(r.status, 0, r.stderr); return r.stdout; };

test("secrets are made once, without a file store, and only their owner can read them", () => folder((at) => {
  run(at("setup.sh"), ["secrets"]); const files = [".env", ".env.admin", "../storage/.env.clickhouse"], read = () => files.map((f) => readFileSync(at(f), "utf8")), first = read();
  for (const f of files) assert.equal(statSync(at(f)).mode & 0o777, 0o600, f);
  const word = /CH_ADMIN_PASSWORD=(\w{48})/.exec(first[1])[1]; assert.ok(!first[0].includes(word), "the server's file holds only the hash");
  run(at("setup.sh"), ["secrets"]); assert.deepEqual(read(), first);
}));
test("without Docker: this machine only, on the chosen port, and the user `default` has no way in", () => folder((at) => {
  writeFileSync(at("program"), '#!/bin/bash\necho "$1 $2"\n'); chmodSync(at("program"), 0o755);
  assert.match(run(at("local.sh"), [], { CLICKHOUSE: at("program"), CLICKHOUSE_PORT: "9123" }), /^server --config-file=.*config\.xml/);
  const web = readFileSync(at("state/clickhouse/config.d/hack.xml"), "utf8"); assert.ok(!web.includes("0.0.0.0")); assert.match(web, /<host>127\.0\.0\.1<\/host><port>9123</);
  assert.match(readFileSync(at("state/clickhouse/users.d/hack.xml"), "utf8"), /<default remove="remove"\/>/);
}));
test("a first load that breaks off before the accounts are made leaves no data in place, so the next start loads again", async () => {
  const { createServer } = await import("node:http"), { execFile } = await import("node:child_process"), root = realpathSync(mkdtempSync(join(tmpdir(), "hack-load-"))), at = (p) => join(root, "warehouse", p);
  let broken = true; const asked = [], db = createServer((q, r) => { let t = ""; q.setEncoding("latin1").on("data", (c) => (t += c)).on("end", () => {
    asked.push(t); const no = broken && t.startsWith("CREATE USER"); r.writeHead(no ? 500 : 200).end(no ? "broken off" : /FROM system\.databases/.test(t) ? "0" : "2"); }); });
  try {
    await new Promise((done) => db.listen(0, "127.0.0.1", done)); mkdirSync(at(".")); symlinkSync(join(import.meta.dirname, "../../access"), join(root, "access")); for (const f of ["reporting.mjs", "calls.mjs", "ch.mjs"]) cpSync(join(import.meta.dirname, "..", f), at(f));
    writeFileSync(at(".env"), `CH_URL=http://127.0.0.1:${db.address().port}\nCH_ADMIN_USER=a\n`); writeFileSync(at(".env.admin"), "CH_ADMIN_PASSWORD=b\n");
    const { DuckDBInstance } = createRequire(join(import.meta.dirname, "../../access/package.json"))("@duckdb/node-api"), made = await DuckDBInstance.create(at("t.duckdb")), c = await made.connect(); await c.run("CREATE TABLE fact_stock_day AS SELECT 'a' AS id UNION ALL SELECT 'b'"); c.closeSync(); made.closeSync();
    const load = () => new Promise((done) => execFile(process.execPath, [at("reporting.mjs"), at("t.duckdb")], { env: { PATH: process.env.PATH } }, (e, out, err) => done({ code: e?.code ?? 0, out, err }))), renamed = () => asked.some((x) => x.startsWith("RENAME DATABASE reporting_next TO reporting"));
    const first = await load(); assert.notEqual(first.code, 0); assert.match(first.err, /broken off/); assert.equal(renamed(), false);
    broken = false; const second = await load(); assert.equal(second.code, 0, second.err); assert.equal(renamed(), true);
  } finally { db.close(); rmSync(root, { recursive: true, force: true }); }
});
