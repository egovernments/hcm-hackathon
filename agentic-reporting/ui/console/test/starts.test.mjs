// The server's own files can be read by node: two things with one name stop it at once, and neither the build nor the type check sees that.
import assert from "node:assert/strict"; import { spawnSync } from "node:child_process"; import { readdirSync } from "node:fs"; import { join } from "node:path"; import test from "node:test";
const dir = join(import.meta.dirname, "..");
for (const f of readdirSync(dir).filter((x) => x.endsWith(".mjs"))) test(`${f} can be read`, () => { const r = spawnSync(process.execPath, ["--check", join(dir, f)], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); });
