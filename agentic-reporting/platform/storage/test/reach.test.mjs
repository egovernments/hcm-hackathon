// Which sign-in a test may use. Needs no service: every case must be decided before anything is asked.
import assert from "node:assert/strict"; import { mkdtempSync, rmSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { after, test } from "node:test";
import { login, token } from "./login.mjs"; import { identity, reach, today } from "./reach.mjs"; import { Browser, password } from "../../door/test/browser.mjs";
const made = [], folder = (...hosts) => { const d = mkdtempSync(join(tmpdir(), "hack-signin-")); made.push(d); writeFileSync(join(d, "issuers.json"), JSON.stringify({ issuers: hosts.map((h) => ({ issuer: `https://${h}/realms/A` })) })); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const trial = folder("signin.trial.test"), live = folder("signin.example.org"), mixed = folder("signin.trial.test", "signin.example.org"), none = folder();
test("a trial's sign-in works: named, or beside a trial's own copy", () => { assert.equal(identity({ IDENTITY: trial }, live), trial); assert.equal(identity({}, trial), trial); });
test("this copy's own sign-in, on this machine only, is a trial's", () => { assert.equal(identity({}, undefined), join(import.meta.dirname, "../../identity")); const near = folder("127.0.0.1:8520", "localhost:8520"); assert.equal(identity({}, near), near); assert.throws(() => identity({}, folder("127.0.0.1.example.org")), /live's/); });
test("live's never by default, and not by name alone", () => {
  assert.throws(() => identity({}, live), /Nothing was asked: IDENTITY is not set/); assert.throws(() => identity({ IDENTITY: "" }, live), /IDENTITY is not set/); assert.throws(() => identity({ IDENTITY: live }, trial), /IDENTITY names live's/);
  assert.throws(() => identity({}, mixed), /live's/); assert.throws(() => identity({}, none), /live's/); assert.throws(() => identity({ IDENTITY: "/there/is/none" }, trial), /no readable issuers/);
  assert.throws(() => identity({}, folder("signin.test.example.org")), /live's/); assert.throws(() => identity({}, folder("0.0.0.0:8520")), /live's/);
});
test("live's on purpose: only with today's date", () => { assert.equal(identity({ SIGNIN_LIVE_OK: today() }, live), live); for (const d of ["yes", "2026-01-01", ""]) assert.throws(() => identity({ SIGNIN_LIVE_OK: d }, live), /Nothing was asked/); });
test("every helper stops before its first question", async () => {
  const before = { ...process.env }, real = globalThis.fetch; let asked = 0; globalThis.fetch = async () => { asked++; throw new Error("asked"); }; process.env.IDENTITY = live; delete process.env.SIGNIN_LIVE_OK;
  try {
    assert.throws(() => token("state"), /Nothing was asked/); assert.throws(() => reach("https://signin.example.org/x"), /Nothing was asked/); await assert.rejects(login("http://127.0.0.1:9", "state"), /Nothing was asked/);
    assert.throws(() => password("HCMDEMO", "state"), /Nothing was asked/); await assert.rejects(new Browser().go("http://127.0.0.1:9/"), /Nothing was asked/);
    assert.equal(asked, 0);
  } finally { globalThis.fetch = real; if (before.IDENTITY === undefined) delete process.env.IDENTITY; else process.env.IDENTITY = before.IDENTITY; if (before.SIGNIN_LIVE_OK) process.env.SIGNIN_LIVE_OK = before.SIGNIN_LIVE_OK; }
});
