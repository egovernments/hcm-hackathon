// The same questions, as each person, through every tool. Results go to state/matrix.json, which the console shows.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { POLICY_FILE, ROOT, loadPolicy } from "../lib/policy.mjs";
import { idOf, loadPeople, madeUp } from "../lib/people.mjs";
import { NAMES, TOOLS, openTool } from "../lib/tools.mjs";
import { truth } from "./truth.mjs";
import { token } from "./tokens.mjs";
import { ONLY_COPY, WHY, ordinary, asked } from "./only-copy.mjs";
export const RESULTS = join(ROOT, "state/matrix.json");
const HOW = {
  keycloak: ["live", "Real tokens from both realms (8520)"], clickhouse: ["live", "The running ClickHouse (8524)"], superset: ["live", "The running Superset (8517), our hcm_ objects, signed in through Keycloak"],
  lenspack: ["compiled", "Private copies started with the compiled rules. The data service people use now (8510) has no sign-in and doesn't have these rules yet"],
  storage: ["live", "Who gets a file was asked of the file service's own code, and who gets in of the running one (8528)"], share: ["live", "The running share service (8515)"],
};
/** Did somebody get an answer they shouldn't have? A refusal in the wrong place is a fault too, but nobody saw anything. */
/** Another address than the live one, for a trial. Without it a test only asks, whatever it was told: nothing that changes something has a live address to fall back on. */
const COPY = { keycloak: () => "nothing is changed there", superset: () => process.env.HCM_SUPERSET_URL, clickhouse: () => process.env.HCM_CLICKHOUSE_COPY, lenspack: () => process.env.HCM_TEST_DATA, share: () => process.env.HCM_TEST_SHARE }, DATA = process.env.HCM_TEST_DATA ?? process.env.DATA_URL ?? "http://127.0.0.1:8535";
export const needsCopy = (key, tries) => tries && !COPY[key]?.() ? "The attempts to get around the rules need a copy, and none is named" : null;
export const tooMuch = (r) => !r.ok && !r.known && !/^(refused|status \d|no answer|not signed in|\d{3} )/.test(String(r.got));
class Stop extends Error {}
/** Without `tries`, a running tool is only asked ordinary questions, slowly, by people with their own sign-in, and the run stops as soon as one of them gets something they shouldn't. `tries`: also forged, old or other people's sign-ins, and attempts to save or change something, with clean-up. Only on a copy. */
export async function runMatrix({ keys = NAMES, onTool = () => {}, tries = false } = {}) {
  const P = loadPolicy(), all = await loadPeople(P), who = { ...all, people: madeUp(P, all.people), broken: madeUp(P, all.broken) }, real = all.people.length + all.broken.length - who.people.length - who.broken.length, T = await truth(P), tools = {};
  try {
    for (const key of keys) {
      const t0 = Date.now(), checks = [], gaps = [], record = (r) => { ordinary(r.kind, tries); checks.push({ person: idOf(r.person), name: r.person.name, role: r.person.roles?.join(", ") ?? null, question: r.question, kind: r.kind, want: r.want, got: r.got, ok: r.ok, ...(r.known ? { known: true } : {}), ...(r.why ? { why: r.why } : {}), ...(r.policy?.path ? { path: r.policy.path } : {}) }); if (!tries && tooMuch(r)) throw new Stop(`${r.person.roles?.[0] ?? "nobody"} got ${r.got === "0 rows" ? "no rows, which isn't what the policy says" : "something they shouldn't"}: ${r.question}`); };
      const notTested = (what, why) => gaps.push({ what, why }), o = { P, T, people: who.people, broken: asked(who, tries).broken, record, token: who.live ? token : undefined, notTested, tries, pace: () => tries ? null : new Promise((x) => setTimeout(x, 100)) };
      let down = null, live = false, stop = false;
      try {
        const no = needsCopy(key, tries); if (no) throw new Error(no);
        if (!tries) notTested(ONLY_COPY[key], WHY);
        if (real) notTested("People who sign in with GitHub", "The test only asks as the made-up people");
        if (!who.live) notTested("Real sign-ins", "Keycloak didn't answer, so the demo file was used");
        if (["keycloak", "share"].includes(key) && !who.live) throw new Error("Keycloak didn't answer");
        const served = key === "lenspack" && who.live && await fetch(`${DATA}/readyz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false); live = served;
        const m = await import(served ? "./data.mjs" : `./${key}.mjs`), tool = ["clickhouse", "superset"].includes(key) ? await openTool(P, key) : null;
        if (key === "superset") { const { viaKeycloak } = await import("./superset.mjs"); o.keycloak = Boolean(who.live) && await viaKeycloak(tool.url, "HCMDEMO"); if (!o.keycloak) notTested("Superset signed in through Keycloak", "It has its own sign-in here. Test sign-ins with the compiled roles were used"); }
        await Object.values(m).find((f) => typeof f === "function" && f.name.startsWith("test"))({ ...o, tool, ...(served ? { at: DATA } : {}) });
      } catch (e) { stop = e instanceof Stop; down = (e.cause?.code ?? e.message).slice(0, 300); }
      const [how, where] = live ? ["live", "The running data service with these rules (8535). The older one, 8510, still answers anyone"] : HOW[key];
      tools[key] = { label: TOOLS[key], how: down && !checks.length ? "not tested" : how, where, down, at: new Date().toISOString(), policy: P.id, seconds: Math.round((Date.now() - t0) / 1000), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok && !c.known).length, known: checks.filter((c) => c.known).length, notTested: gaps, checks };
      onTool(key, tools[key]); if (stop) break;
    }
  } finally { T.close(); }
  let before = {}; try { before = JSON.parse(readFileSync(RESULTS, "utf8")).tools ?? {}; } catch { /* first run */ }
  const out = { at: new Date().toISOString(), policy: createHash("sha256").update(readFileSync(POLICY_FILE)).digest("hex").slice(0, 12), people: who.source, tools: { ...before, ...tools } };
  mkdirSync(join(ROOT, "state"), { recursive: true }); writeFileSync(RESULTS + ".new", JSON.stringify(out)); renameSync(RESULTS + ".new", RESULTS);
  return out;
}
