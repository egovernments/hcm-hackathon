// Without --tries, the questions for a running tool only read. Every request is caught here; none goes out.
import assert from "node:assert/strict"; import { readFileSync } from "node:fs"; import { test } from "node:test";
import { testClickhouse } from "../matrix/clickhouse.mjs"; import { testShare } from "../matrix/share.mjs"; import { NAMES } from "../lib/tools.mjs"; import { ONLY_COPY, asked, isOrdinary, ordinary } from "../matrix/only-copy.mjs"; import { madeUp } from "../lib/people.mjs"; import { loadPolicy } from "../lib/policy.mjs";
const P = loadPolicy(), who = (username, role, areas, tenant = "HCMDEMO") => ({ tenant, username, name: username, roles: [role], areas, campaigns: ["*"] });
const people = [who("national", "national", ["*"]), who("state", "state", ["Zemebodor"]), who("district", "district", ["Zemebodor/Belepim"]), who("supervisor", "supervisor", ["Zemebodor/Belepim/Triavizu"]), who("analyst", "analyst", ["Zemebodor"]), who("partner", "partner", ["Zemebodor"]), who("other-district", "district", ["Zemebodor/Belepim"], "HCMOTHER"), who("other-national", "national", ["*"], "HCMOTHER")];
const T = { all: async () => [], columns: {}, expected: async () => ({ open: true, rows: new Map(), why: {} }) }, token = async (t, u) => `${Buffer.from('{"alg":"x"}').toString("base64url")}.${Buffer.from(JSON.stringify({ u })).toString("base64url")}.signature-${u}`;
/** Runs `f` with every request caught, answered by `answer`. */
async function caught(f, answer) { const sent = [], real = globalThis.fetch; globalThis.fetch = async (url, o = {}) => { sent.push({ url: String(url), method: o.method ?? "GET", body: o.body ? String(o.body) : "", headers: JSON.stringify(o.headers ?? {}) }); return answer(String(url), o); }; try { await f(); } finally { globalThis.fetch = real; } return sent; }
test("ClickHouse: only SELECT, nothing outside its own tables, and no sign-in but the service's and the analyst's own", async () => {
  const sent = await caught(() => testClickhouse({ P, T, people, broken: [], token, record: () => {}, tool: { url: "http://ch.test", database: "d", secrets: () => ({ hcm_gateway: "x" }), ch: { run: () => { throw new Error("the administrator was used"); } } } }), () => new Response("Code: 497. DB::Exception: no", { status: 403 }));
  assert.ok(sent.length > 40, `${sent.length}`); for (const { url, body } of sent) { const sql = body || new URL(url).searchParams.get("query") || ""; assert.match(sql, /^\s*SELECT\b/i, sql); assert.doesNotMatch(sql, /\b(INSERT|CREATE|ALTER|DROP|GRANT|REVOKE|SET ROLE)\b|\b(url|file)\(/i, sql); assert.doesNotMatch(sql, /OR 1 ?= ?1|\bUNION\b|throwIf/i, sql); }
});
test("The sharing service: only GET, and no changed or made-up sign-in", async () => {
  const sent = await caught(() => testShare({ P, people, broken: [], token, record: () => {}, notTested: () => {} }), (url) => Response.json(url.endsWith("/roles") ? { signIn: "token" } : { me: { can: {} }, areas: [] })), good = new Set(await Promise.all(people.map(async (p) => `Bearer ${await token(p.tenant, p.username)}`)));
  assert.ok(sent.length >= people.length); for (const x of sent) { assert.equal(x.method, "GET"); const h = JSON.parse(x.headers); assert.ok(!h.authorization || good.has(h.authorization), "a sign-in that isn't theirs"); assert.ok(!("x-demo-role" in h)); }
});
test("The tests ask as made-up people only", () => { const real = who("gh-somebody", "national", ["*"]); assert.ok(madeUp(P, [...people, real]).every((p) => p.username !== "gh-somebody")); });
test("Every attempt to get around the rules stands behind the switch, in every tool", () => {
  for (const f of ["keycloak", "clickhouse", "superset", "data"]) { const s = readFileSync(new URL(`../matrix/${f}.mjs`, import.meta.url), "utf8"), stop = s.search(/^  if \(!tries\) return/m); assert.ok(stop > 0, f); assert.doesNotMatch(s.slice(0, stop), /await (tryIt|closed|shut|within)\(|^ +(none|works|no)\(|OR 1 ?= ?1|sqllab|rowlevelsecurity/m, f); }
  for (const f of ["share", "storage"]) for (const l of readFileSync(new URL(`../matrix/${f}.mjs`, import.meta.url), "utf8").split("\n").filter((x) => /^  closed\(/.test(x) && f === "storage")) assert.fail(l.slice(0, 90));
});
test("On a running tool anything but an ordinary question stops the run", () => {
  assert.throws(() => ordinary("way round", false), /only run on a copy/); assert.throws(() => ordinary(undefined, false)); ordinary("question", false); ordinary("way round", true); for (const k of NAMES) assert.ok(ONLY_COPY[k]?.length > 20, k);
});
test("ClickHouse and the sharing service record nothing but ordinary questions", async () => {
  const kinds = [], record = (r) => { kinds.push(r.kind); };
  await caught(() => testClickhouse({ P, T, people, broken: [], token, record, tool: { url: "http://ch.test", database: "d", secrets: () => ({ hcm_gateway: "x" }), ch: {} } }), () => new Response("Code: 497. DB::Exception: no", { status: 403 }));
  await caught(() => testShare({ P, people, broken: [], token, record, notTested: () => {} }), (url) => Response.json(url.endsWith("/roles") ? { signIn: "both" } : { me: { can: {} }, areas: [] }));
  assert.ok(kinds.length > 40); assert.deepEqual([...new Set(kinds)], ["question"]);
});
test("Accounts that are broken on purpose are only asked on a copy", () => {
  const who = { people: [1], broken: [2] }; assert.deepEqual(asked(who, false), { people: [1], broken: [] }); assert.deepEqual(asked(who, true).broken, [2]);
  assert.match(readFileSync(new URL("../matrix/run.mjs", import.meta.url), "utf8"), /broken: asked\(who, tries\)\.broken, record/);
});
test("The page counts only ordinary questions by people with a proper account", () => {
  assert.equal(isOrdinary({ kind: "question", person: "HCMDEMO.district" }), true);
  for (const c of [{ kind: "way round", person: "HCMDEMO.district" }, { kind: "question", person: "HCMDEMO.no-area" }, { person: "HCMDEMO.state" }]) assert.equal(isOrdinary(c), false);
});
