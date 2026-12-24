// Restoring a safe copy: a damaged copy or a short table must never reach the tables in use. ClickHouse is a stand-in in a folder of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

/** Restores one table of 3 rows. `arrive`: how many the stand-in says arrived. Gives back every statement it was sent. */
function restore({ damaged = false, arrive = 3, args = [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hack-safe-"))), copy = join(root, "copy");
  try {
    mkdirSync(copy); copyFileSync(join(import.meta.dirname, "../safe.mjs"), join(root, "safe.mjs")); writeFileSync(join(root, "log"), "");
    writeFileSync(join(root, "ch.mjs"), `import { appendFileSync } from "node:fs"; export const url = "http://127.0.0.1:9";
      export const ch = async (q) => { appendFileSync(${JSON.stringify(join(root, "log"))}, String(q).split("\\n")[0] + "\\n"); return ""; };
      export const rows = async (q) => ({ data: [[q.includes("count()") ? ${arrive} : 1]] });`);
    const data = gzipSync("three rows"), sha256 = createHash("sha256").update(data).digest("hex");
    writeFileSync(join(copy, "t.gz"), damaged ? gzipSync("other rows") : data);
    writeFileSync(join(copy, "clickhouse.json"), JSON.stringify({ tables: [{ db: "reporting", table: "fact", rows: 3, file: "t.gz", sha256, create: "CREATE TABLE reporting.fact (`a` String) ENGINE = MergeTree ORDER BY tuple()" }] }));
    const r = spawnSync(process.execPath, [join(root, "safe.mjs"), "restore", copy, ...args], { encoding: "utf8" });
    return { code: r.status, says: r.stdout + r.stderr, sent: readFileSync(join(root, "log"), "utf8").split("\n").filter(Boolean) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const at = (r, word) => r.sent.findIndex((s) => s.startsWith(word));

test("a whole copy: filled aside, then put in place in one step", () => {
  const r = restore(); assert.equal(r.code, 0, r.says); assert.match(r.sent[at(r, "INSERT")], /`reporting`\.`fact__safe`/); assert.ok(at(r, "EXCHANGE") > at(r, "INSERT"));
});
test("a damaged file: ClickHouse isn't asked for anything", () => { const r = restore({ damaged: true }); assert.notEqual(r.code, 0); assert.match(r.says, /damaged\. Nothing was changed/); assert.deepEqual(r.sent, []); });
test("rows are missing: the table in use stays", () => { const r = restore({ arrive: 2 }); assert.notEqual(r.code, 0); assert.match(r.says, /2 rows, not 3/); assert.equal(at(r, "EXCHANGE"), -1); });
test("with --as, only databases of that name are touched", () => { const r = restore({ args: ["--as", "_x"] }); assert.equal(r.code, 0, r.says); assert.ok(r.sent.length > 4); for (const s of r.sent) assert.match(s, /`reporting_x`/); assert.ok(r.sent.every((s) => !/`reporting`/.test(s))); });
