// Files: whose folder is whose, and which standing keys the file store may have.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { loadPolicy } from "../lib/policy.mjs";
import { SERVICES, compileStorage } from "../lib/tool-storage.mjs";
import { privateCopy } from "./copy.mjs";

const P = loadPolicy(), NOW = new Date("2026-12-22T09:00:00Z");
const person = (username, role, area, more = {}) => ({ tenant: "HCMDEMO", username, name: username, roles: [role], areas: [area], campaigns: ["*"], ...more });
const PEOPLE = [person("nat", "national", "*"), person("sta", "state", "North"), person("ana", "analyst", "North"), person("dis", "district", "North/Hill"), person("sup", "supervisor", "North/Hill/Top"),
  person("par", "partner", "North"), person("adm", "admin", "*"), person("oth", "state", "North", { tenant: "HCMOTHER" })];
const statements = (all, name) => all[name].policy.Statement;
const files = (all, name) => statements(all, name).filter((s) => s.Action.includes("s3:GetObject")).flatMap((s) => s.Resource.map((r) => r.replace("arn:aws:s3:::", ""))).sort();

test("each person gets their own folders and nothing above or beside them", () => {
  const all = compileStorage(P, PEOPLE, NOW).people;
  assert.deepEqual(Object.fromEntries(Object.keys(all).map((n) => [n, files(all, n)])), {
    hcm_hcmdemo_nat: ["reports/ng.state/internal/*"],
    hcm_hcmdemo_sta: ["datasets/ng.state/internal/North/*", "reports/ng.state/internal/North/*"],
    hcm_hcmdemo_ana: ["datasets/ng.state/internal/North/*", "reports/ng.state/internal/North/*"],
    hcm_hcmdemo_dis: ["reports/ng.state/internal/North/Hill/*"],
    hcm_hcmdemo_sup: ["reports/ng.state/internal/North/Hill/Top/*"],
    hcm_hcmdemo_par: ["reports/ng.state/partner/North/*"],
    hcm_hcmdemo_adm: [],
    hcm_hcmother_oth: ["datasets/xx.other/internal/North/*", "reports/xx.other/internal/North/*"],
  });
});

test("reading and listing only, and a list shows no more names than may be read", () => {
  const all = compileStorage(P, PEOPLE, NOW).people;
  for (const name of Object.keys(all)) {
    const listed = [];
    for (const s of statements(all, name)) {
      assert.equal(s.Effect, "Allow"); assert.equal(s.Action.length, 1);
      if (s.Action[0] === "s3:GetObject") continue;
      assert.equal(s.Action[0], "s3:ListBucket", name);
      assert.ok(s.Condition?.StringLike?.["s3:prefix"]?.length, `${name} may list a whole bucket`);
      listed.push(...s.Condition.StringLike["s3:prefix"].map((p) => `${s.Resource[0].replace("arn:aws:s3:::", "")}/${p}`));
    }
    assert.deepEqual(listed.sort(), files(all, name));
  }
});

test("a broken sign-in, or a campaign that has ended, gives no entry at all", () => {
  const broken = [person("a", "state", "*"), person("b", "minister", "North"), { ...person("c", "state", "North"), roles: ["state", "national"] }, { ...person("d", "state", "North"), campaigns: [] }, person("e", "state", "North", { tenant: "NOPE" })];
  assert.deepEqual(compileStorage(P, broken, NOW).people, {});
  assert.deepEqual(Object.keys(compileStorage(P, PEOPLE, new Date("2030-01-01")).people), ["hcm_hcmdemo_adm"], "the administrator has access without a campaign, and no files");
});

test("a link ends when the policy says, and only the set-up key may do everything", () => {
  assert.equal(compileStorage(P, [], NOW).linkSeconds, P.data.time_limits.signed_link_minutes * 60);
  for (const [name, may] of Object.entries(SERVICES)) if (name !== "setup") for (const a of may) assert.match(a, /^(Read|List|Write|Tagging):(datasets|reports)/, `${name} ${a}`);
  assert.ok(SERVICES["clickhouse-reader"].concat(SERVICES["superset-reader"]).every((a) => !/^Write|reports/.test(a)));
});

let copy;
afterEach(() => { copy?.remove(); copy = null; });
const KEYS = "../storage/secrets/s3.json", keys = (more = {}) => ({ identities: Object.entries({ ...SERVICES, ...more }).map(([name, actions]) => ({ name, actions })) });
async function tool() {
  copy = privateCopy(); copy.write(KEYS, keys());
  return (await copy.load("lib/tool-storage.mjs")).storageTool((await copy.load("lib/policy.mjs")).loadPolicy(), { now: NOW });
}

test("apply writes what plan showed, and somebody who left loses their entry", async () => {
  const t = await tool(), file = join(copy.root, "compiled/storage.json"), first = await t.plan(PEOPLE);
  assert.equal(existsSync(file), false, "plan writes nothing");
  assert.equal(first.changes.filter((c) => c.do === "add").length, PEOPLE.length);
  assert.match(first.changes.find((c) => c.id === "files:hcm_hcmdemo_dis").plain, /may get files in reports\/ng\.state\/internal\/North\/Hill\/$/);
  await t.apply(first.changes);
  assert.deepEqual((await t.plan(PEOPLE)).changes, []);
  const less = await t.plan(PEOPLE.filter((p) => p.username !== "sup"));
  assert.deepEqual(less.changes.map((c) => [c.do, c.id]), [["remove", "files:hcm_hcmdemo_sup"]]);
  await t.apply(less.changes);
  assert.ok(!readFileSync(file, "utf8").includes("hcm_hcmdemo_sup"));
  const moved = await t.plan(PEOPLE.filter((p) => p.username !== "sup").map((p) => (p.username === "dis" ? { ...p, areas: ["North/Lake"] } : p)));
  assert.deepEqual(moved.changes.map((c) => [c.do, c.id]), [["change", "files:hcm_hcmdemo_dis"]]);
});

test("a key the policy doesn't know, or one that may do more, is reported and not touched", async () => {
  const t = await tool(); await t.apply((await t.plan(PEOPLE)).changes);
  copy.write(KEYS, keys({ stranger: ["Read:reports"], "clickhouse-reader": ["List:datasets", "Read:datasets", "Write:datasets"] }));
  const before = readFileSync(join(copy.root, KEYS), "utf8"), { changes } = await t.plan(PEOPLE);
  assert.deepEqual(changes.map((c) => [c.do, c.id]), [["report", "key:clickhouse-reader"], ["report", "key:stranger"]]);
  assert.match(changes[0].plain, /may also do Write:datasets$/);
  assert.match(changes[1].plain, /a key for "stranger" that the policy doesn't know$/);
  await t.apply(changes);
  assert.equal(readFileSync(join(copy.root, KEYS), "utf8"), before);
});

test("keys that can't be read are said to be unchecked, not fine", async () => {
  const t = await tool(); copy.write(KEYS, "{ half a file");
  assert.match((await t.plan(PEOPLE)).notes.join(" "), /weren't checked/);
});
