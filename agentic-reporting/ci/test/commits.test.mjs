import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { people, problems, untested } from "../commits.mjs";

// Put together here, because checks for personal data take any written-out address for a real one.
const at = (name, host) => [name, host].join("@"), BOT = at("noreply", "anthropic.com"), US = at("1+a", "users.noreply.github.com");
const GOOD = `fix(start): say which program needs a port that is taken (#12)

Why: the message named only the number, so people didn't know what to stop.
Checks: started once with a free and once with a taken port. Not checked: macOS.

Refs #12
Co-Authored-By: Somebody <${BOT}>`;
const only = (message, words) => { const found = problems(message); assert.equal(found.length, 1, JSON.stringify(found)); assert.match(found[0], words); };

test("a message in the right form passes, with an issue or with the reason why there is none", () => {
  assert.deepEqual(problems(GOOD), []);
  assert.deepEqual(problems(GOOD.replace(" (#12)", "").replace("Refs #12", "No issue: found while testing.")), []);
  assert.deepEqual(problems(GOOD.replace("Refs #12", "Closes #12")), []);
});
test("the example in COMMITS.md passes its own check", () => {
  const page = readFileSync(new URL("../COMMITS.md", import.meta.url), "utf8"), example = /## Example\n[\s\S]*?```\n([\s\S]*?)```/.exec(page)?.[1];
  assert.ok(example); assert.deepEqual([...problems(example), ...untested(example, ["start.sh"])], []);
});
test("the subject: form, type, length, full stop and empty words", () => {
  only(GOOD.replace("fix(start): say", "Say"), /isn't "type\(part\)/);
  only(GOOD.replace("fix(start)", "fix"), /isn't "type\(part\)/);
  only(GOOD.replace("fix(", "fixed("), /isn't one of the types/);
  only(GOOD.replace("is taken (", "is taken. ("), /full stop/);
  only(GOOD.replace("say which program needs a port that is taken", "various fixes"), /doesn't say what is different/);
  const long = (n) => GOOD.replace("say which program needs a port that is taken", "x".repeat(n - "fix(start):  (#12)".length));
  assert.deepEqual(problems(long(72)), []); only(long(73), /73 characters/);
});
test("Why and Checks must be there and say something", () => {
  only(GOOD.replace(/^Why: .*$/m, "It was wrong."), /"Why:"/); only(GOOD.replace(/^Checks: .*$/m, "Checks: "), /"Checks:"/);
  only(GOOD.replace("\n\nWhy", "\nWhy"), /second line/);
});
test("an issue is named, and the same one below", () => {
  only(GOOD.replace(" (#12)", ""), /names no issue/); only(GOOD.replace("Refs #12", "Refs #123"), /"Refs #12"/); only(GOOD.replace("Refs #12\n", ""), /"Refs #12"/);
});
test("nothing private, and the finding doesn't repeat it", () => {
  const address = ["10", "1", "2", "3"].join("."), email = at("somebody", "mail.test"), home = ["", "home", "somebody", "x"].join("/");
  for (const [thing, words] of [[address, /address of a machine/], [email, /email address/], [home, /home folder/]]) for (let twice = 0; twice < 2; twice++) {
    const m = GOOD.replace("macOS", thing); only(m, words); assert.ok(!problems(m).join().includes(thing));
  }
  assert.deepEqual(problems(GOOD.replace("macOS", "127.0.0.1:8518, version 1.2.3 and " + at("somebody", "example.org"))), []);
  assert.equal(people([US, email]).length, 1); assert.deepEqual(people([US]), []);
});
test("a fix brings a test or the reason why not; other types needn't", () => {
  for (const f of ["app/test/redirects.mjs", "app/catalogue/lib.test.mjs", "services/export/tests/test_export.py", "test_one.py"]) assert.deepEqual(untested(GOOD, ["start.sh", f]), [], f);
  for (const f of ["start.sh", "test.sh", "app/latest/a.mjs", "docs/contest.md"]) assert.match(untested(GOOD, [f]).join(), /fix without a test/, f);
  assert.deepEqual(untested(GOOD + "\nNo test: it only changes a printed line.", ["start.sh"]), []); assert.equal(untested(GOOD + "\nNo test:", ["start.sh"]).length, 1);
  assert.deepEqual(untested(GOOD.replace("fix(", "docs("), ["README.md"]), []);
});
test("only commits after the given one count, only in our folder, and one wrong message fails the run", () => {
  const dir = mkdtempSync(join(tmpdir(), "commits-")), as = US;
  const env = { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: as, GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: as, GIT_CONFIG_GLOBAL: "/dev/null" };
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { env, encoding: "utf8" }).trim(); git("init", "-q"); mkdirSync(join(dir, "agentic-reporting"));
  mkdirSync(join(dir, "agentic-reporting/test")); const TOLD = GOOD + "\nNo test: only words change.";
  const commit = (file, message) => { writeFileSync(join(dir, file), message + Math.random()); git("add", "-A"); git("commit", "-q", "-m", message); return git("rev-parse", "HEAD"); };
  const run = (from) => { try { return [0, execFileSync(process.execPath, [fileURLToPath(new URL("../commits.mjs", import.meta.url)), from], { cwd: dir, env, encoding: "utf8" })]; } catch (e) { return [e.status, e.stdout]; } };
  const old = commit("agentic-reporting/a", "stuff"); commit("other", "stuff of somebody else"); commit("agentic-reporting/a", TOLD);
  const [good, said] = run(old); assert.equal(good, 0, said); assert.match(said, /1 new commits, 0 wrong/);
  commit("agentic-reporting/a", "more stuff"); const [bad, why] = run(old); assert.equal(bad, 1); assert.match(why, /2 new commits, 1 wrong/);
  const before = commit("agentic-reporting/test/a.mjs", GOOD); assert.equal(run(old)[1].match(/fix without a test/g), null, "with a test file it is fine");
  commit("agentic-reporting/a", GOOD); assert.match(run(before)[1], /1 new commits, 1 wrong/); git("rm", "-q", "agentic-reporting/test/a.mjs"); git("commit", "-q", "-m", GOOD); assert.match(run(before)[1], /2 new commits, 2 wrong/, "taking a test away doesn't count as one");
});
