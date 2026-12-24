// Restoring the stored files: a damaged copy changes nothing; otherwise only what is missing or different comes back. The store is a stand-in in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sha = (s) => createHash("sha256").update(s).digest("hex");
/** The safe copy holds a = "one" and b = "two". `has`: what the store holds before. Gives back what was written to it. */
function run(what, has, { damaged = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hack-safe-"))), at = (p) => join(root, p);
  try {
    mkdirSync(at("lib")); mkdirSync(at("copy/files"), { recursive: true }); copyFileSync(join(import.meta.dirname, "../safe.mjs"), at("safe.mjs")); symlinkSync(join(import.meta.dirname, "../node_modules"), at("node_modules")); writeFileSync(at("log"), "");
    writeFileSync(at("lib/s3.mjs"), `import { appendFileSync } from "node:fs"; const has = ${JSON.stringify(has)}; export const env = { S3_ENDPOINT: "none" }; export async function* list() {}
      export const client = () => ({ send: async (c) => { const x = has[c.input.Key]; if (x === undefined) throw Object.assign(new Error("missing"), { $metadata: { httpStatusCode: 404 } }); return { Body: { transformToByteArray: async () => Buffer.from(x) } }; } });
      export const put = async (b, k, body) => { has[k] = body.toString(); appendFileSync(${JSON.stringify(at("log"))}, b + "/" + k + "\\n"); };`);
    const files = [["a", "one"], ["b", "two"]].map(([key, body]) => { writeFileSync(at(`copy/files/${sha(body)}`), damaged && key === "b" ? "broken" : body); return { bucket: "reports", key, sha256: sha(body) }; });
    writeFileSync(at("copy/files.json"), JSON.stringify({ files }));
    const r = spawnSync(process.execPath, [at("safe.mjs"), what, at("copy")], { encoding: "utf8" }); return { code: r.status, says: r.stdout + r.stderr, put: readFileSync(at("log"), "utf8").split("\n").filter(Boolean) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("what is missing or different comes back, the rest isn't written again", () => {
  const r = run("restore", { a: "one", b: "changed" }); assert.equal(r.code, 0, r.says); assert.deepEqual(r.put, ["reports/b"]); assert.deepEqual(run("restore", {}).put, ["reports/a", "reports/b"]);
});
test("a damaged copy changes nothing", () => { const r = run("restore", {}, { damaged: true }); assert.notEqual(r.code, 0); assert.match(r.says, /damaged\. Nothing was changed/); assert.deepEqual(r.put, []); });
test("check only looks, and ends red when a file is missing", () => { const r = run("check", { a: "one" }); assert.equal(r.code, 1); assert.match(r.says, /1 missing or different/); assert.deepEqual(r.put, []); });
