// ClickHouse for the reports alone: it needs no file store, its secrets stay private, and without Docker it answers on this machine only.
import assert from "node:assert/strict"; import { spawnSync } from "node:child_process"; import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { test } from "node:test";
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
