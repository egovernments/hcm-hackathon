// node --test scripts/make-visibility.test.mjs   (needs the packages of platform/access)
// What partners may see is worked out from the access policy. Messages give numbers only, never which keys they are about.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const app = join(import.meta.dirname, ".."), access = join(app, "../platform/access"), { parse, stringify } = createRequire(join(access, "lib/policy.mjs"))("yaml");
const pack = parse(readFileSync(join(app, "packs/campaign/pack.yaml"), "utf8")), policy = parse(readFileSync(join(access, "policy.yaml"), "utf8"));
/** Runs the script in a folder of its own. more: keys the pack gets on top. */
function make(t, { more = {}, options = [], before } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "visibility-")), file = join(dir, "visibility.json"); t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "pack.yaml"), stringify({ measures: [...pack.measures, ...(more.measures ?? [])].map(({ key }) => ({ key })), dimensions: [...pack.dimensions, ...(more.dimensions ?? [])].map(({ key }) => ({ key })) }));
  if (before !== undefined) writeFileSync(file, before);
  const r = spawnSync(process.execPath, [join(app, "scripts/make-visibility.mjs"), dir, ...options], { encoding: "utf8" }), text = existsSync(file) ? readFileSync(file, "utf8") : null;
  return { code: r.status, said: r.stdout + r.stderr, text, get out() { return JSON.parse(text); } };
}
// Read straight from the policy's text here, without the library the script uses.
const partner = policy.roles.partner, settings = { ...Object.fromEntries(Object.entries(policy.open_questions).map(([k, x]) => [k, x.now])), ...policy.tenants[policy.shared_rules_kept_by].differences };
const keysOf = (groups, open) => new Set(Object.entries(groups).filter(([name, g]) => !partner.hidden.includes(name) && open(name, g)).flatMap(([, g]) => g.keys));
const openMeasures = keysOf(policy.measures, (name, g) => ["shown", "area_totals"].includes(g.partners) && (name !== "refusals_referrals_deaths" || settings.partners_see_refusals_referrals_deaths === true));
const openSplits = keysOf(policy.splits, (_, g) => g.partners !== "never");
const levels = policy.place_levels, tooSmall = new Set([...levels.slice(levels.indexOf(partner.lowest) + 1), "locality", "city"]);
for (const k of policy.splits.places.keys) if (tooSmall.has(k)) openSplits.delete(k);

test("every key of the pack gets the policy's answer: what is closed stays closed, what is allowed stays", (t) => {
  const r = make(t); assert.equal(r.code, 0, "the script failed");
  for (const [kind, open] of [["measures", openMeasures], ["dimensions", openSplits]]) {
    const got = Object.entries(r.out[kind]), wanted = pack[kind].map((x) => x.key); assert.equal(got.length, new Set(wanted).size, `${kind}: every key once, and no other`); assert.equal(wanted.filter((k) => !(k in r.out[kind])).length, 0, `${kind}: keys missing`);
    assert.equal(got.filter(([k, yes]) => yes !== false && !open.has(k)).length, 0, `${kind}: open against the policy`);
    assert.equal(got.filter(([k, yes]) => yes !== true && open.has(k)).length, 0, `${kind}: closed against the policy`);
    assert.ok(got.some(([, yes]) => yes) && got.some(([, yes]) => !yes), `${kind}: some of each, or this test says nothing`);
  }
});
test("a new measure or split that nobody has decided on is refused, and named for the access owner", (t) => {
  const more = { measures: [{ key: "brand_new_measure" }], dimensions: [{ key: "brand_new_split" }] }, r = make(t, { more });
  assert.equal(r.code, 0); assert.equal(r.out.measures.brand_new_measure, false); assert.equal(r.out.dimensions.brand_new_split, false); assert.match(r.said, /measure brand_new_measure, dimension brand_new_split/);
  const plain = make(t).out, same = (kind) => Object.entries(plain[kind]).every(([k, v]) => r.out[kind][k] === v); assert.ok(same("measures") && same("dimensions"), "nothing else changes");
});
test("a release stops while something is undecided, and writes nothing", (t) => {
  for (const more of [{ measures: [{ key: "brand_new_measure" }] }, { dimensions: [{ key: "brand_new_split" }] }]) { const r = make(t, { more, options: ["--strict"], before: "as before" }); assert.equal(r.code, 1); assert.equal(r.text, "as before"); }
  assert.equal(make(t, { options: ["--strict"] }).code, 0, "with everything decided it goes on");
});
test("the check finds a file that is missing or out of date, and leaves it alone", (t) => {
  const right = make(t).text, options = ["--check"]; assert.equal(make(t, { options, before: right }).code, 0);
  const none = make(t, { options }); assert.equal(none.code, 1); assert.equal(none.text, null);
  const old = JSON.parse(right), k = Object.keys(old.measures).find((x) => !old.measures[x]); old.measures[k] = true; const changed = JSON.stringify(old, null, 1) + "\n", r = make(t, { options, before: changed }); assert.equal(r.code, 1); assert.equal(r.text, changed);
});
test("the file in the pack is the one the policy gives", () => {
  assert.equal(spawnSync(process.execPath, ["scripts/make-visibility.mjs", "packs/campaign", "--check", "--strict"], { cwd: app }).status, 0, "run node scripts/make-visibility.mjs packs/campaign");
});
