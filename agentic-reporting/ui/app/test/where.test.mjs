// Tests never run on live: without addresses, or with one of live's, nothing starts. And no test file holds one of live's addresses to fall back to.
import assert from "node:assert/strict"; import { spawnSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import test from "node:test";
import { notThere } from "./where.mjs";
const app = path.join(import.meta.dirname, ".."), GOOD = { APP: "http://127.0.0.1:1/", SHARE_AT: "http://127.0.0.1:1", MAIL_AT: "http://127.0.0.1:1", TRUTH: "http://127.0.0.1:1" }, { APP: _a, SHARE_AT: _s, MAIL_AT: _m, TRUTH: _t, ...bare } = process.env;
const start = (file, env) => { const r = spawnSync(process.execPath, [file], { cwd: app, env: { ...bare, ...env }, encoding: "utf8", timeout: 20000 }); return { code: r.status, out: r.stdout + r.stderr }; };
const refused = (r, words) => { assert.equal(r.code, 2, r.out.slice(0, 300)); assert.match(r.out, /^Nothing was started: /); assert.match(r.out, words); assert.doesNotMatch(r.out, /^==|ok  |FAIL/m); };

test("all.mjs starts nothing without every address", () => { for (const k of Object.keys(GOOD)) { const { [k]: _, ...rest } = GOOD; refused(start("test/all.mjs", rest), new RegExp(`${k} is not set`)); } });
test("nor with one of live's, whichever variable it stands in and however the machine is called", () => {
  for (const [k, v, w] of [["APP", "http://127.0.0.1:8518/", /the live app/], ["APP", "http://localhost:8564", /public door/], ["SHARE_AT", "http://127.0.0.1:8515", /live sharing service/], ["MAIL_AT", "http://127.0.0.1:8516", /mailbox/], ["MAIL_AT", "http://127.0.0.1:8518", /the live app/]]) refused(start("test/all.mjs", { ...GOOD, [k]: v }), w);
  assert.match(notThere("APP", "https://reports.example.org/"), /not on this machine/); assert.match(notThere("APP", "nonsense"), /not an address/); assert.match(notThere("APP", "http://127.0.0.1/"), /no port/); assert.equal(notThere("APP", "http://127.0.0.1:18838/"), null);
});
test("a journey started by itself is held to the same", () => { for (const f of ["test/role.mjs", "test/library.mjs", "test/looks.mjs", "test/access.mjs", "test/look.mjs"]) refused(start(f, {}), /APP is not set/); });
test("no test file has an address of live's to fall back to", () => {
  // Read by a person: they name such an address only to refuse it, or as text that is never opened.
  const SEEN = { "test/where.test.mjs": "names them to refuse them", "test/redirects.mjs": "words in an answer", "test/lost-draft.mjs": "a link that is only looked at" };
  const files = ["test", ...fs.readdirSync(path.join(app, "src")).map((d) => `src/${d}/test`), "src/read"].filter((d) => fs.existsSync(path.join(app, d))).flatMap((d) => fs.readdirSync(path.join(app, d)).filter((f) => f.endsWith(".mjs")).map((f) => `${d}/${f}`)); assert.ok(files.length > 40);
  const bad = files.filter((f) => !SEEN[f] && /https?:\/\/[\w.-]+:85(15|16|17|18|40|64)\b/.test(fs.readFileSync(path.join(app, f), "utf8"))); assert.deepEqual(bad, []);
});
test("Report setup's tests and the sharing service's full path have no address of their own either", () => {
  for (const [f, ...a] of [["../console/test/who.mjs"], ["../console/test/quiet.mjs"], ["../../services/share/test/live.mjs", "live"]]) {
    const { SHARE: _1, SHARE_URL: _2, BASE: _3, CONSOLE_URL: _4, ...env } = bare, r = spawnSync(process.execPath, [f, ...a], { cwd: app, env, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 2, f + r.stderr.slice(0, 300)); assert.match(r.stderr, /^Nothing was started: name /, f);
  }
});
