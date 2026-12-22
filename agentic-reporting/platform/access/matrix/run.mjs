// The same questions, as each person, through every tool. Results go to state/matrix.json, which the console shows.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { POLICY_FILE, ROOT, loadPolicy } from "../lib/policy.mjs";
import { idOf, loadPeople } from "../lib/people.mjs";
import { NAMES, TOOLS, openTool } from "../lib/tools.mjs";
import { truth } from "./truth.mjs";
import { token } from "./tokens.mjs";
export const RESULTS = join(ROOT, "state/matrix.json");
const HOW = {
  keycloak: ["live", "Real tokens from both realms (8520)"], clickhouse: ["live", "The running ClickHouse (8524)"], superset: ["live", "The running Superset (8517), our hcm_ objects, signed in through Keycloak"],
  lenspack: ["compiled", "Private copies started with the compiled rules. The data service people use now (8510) has no sign-in and doesn't have these rules yet"],
  storage: ["live", "The running SeaweedFS (8522). Who gets a link was asked of the file service's own code"], share: ["live", "The running share service (8515)"],
};
export async function runMatrix({ keys = NAMES, onTool = () => {} } = {}) {
  const P = loadPolicy(), who = await loadPeople(P), T = await truth(P), tools = {};
  try {
    for (const key of keys) {
      const t0 = Date.now(), checks = [], gaps = [], record = (r) => checks.push({ person: idOf(r.person), name: r.person.name, role: r.person.roles?.join(", ") ?? null, question: r.question, kind: r.kind, want: r.want, got: r.got, ok: r.ok, ...(r.known ? { known: true } : {}), ...(r.why ? { why: r.why } : {}), ...(r.policy?.path ? { path: r.policy.path } : {}) });
      const notTested = (what, why) => gaps.push({ what, why }), o = { P, T, people: who.people, broken: who.broken, record, token: who.live ? token : undefined, notTested };
      let down = null, live = false;
      try {
        if (!who.live) notTested("Real sign-ins", "Keycloak didn't answer, so the demo file was used");
        if (["keycloak", "share"].includes(key) && !who.live) throw new Error("Keycloak didn't answer");
        const served = key === "lenspack" && who.live && await fetch(`${process.env.DATA_URL ?? "http://127.0.0.1:8535"}/readyz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false); live = served;
        const m = await import(served ? "./data.mjs" : `./${key}.mjs`), tool = ["clickhouse", "superset"].includes(key) ? await openTool(P, key) : null;
        if (key === "superset") { const { viaKeycloak } = await import("./superset.mjs"); o.keycloak = Boolean(who.live) && await viaKeycloak(tool.url, "HCMDEMO"); if (!o.keycloak) notTested("Superset signed in through Keycloak", "It has its own sign-in here. Test sign-ins with the compiled roles were used"); }
        await Object.values(m).find((f) => typeof f === "function" && f.name.startsWith("test"))({ ...o, tool });
      } catch (e) { down = (e.cause?.code ?? e.message).slice(0, 300); }
      const [how, where] = live ? ["live", "The running data service with these rules (8535). The older one, 8510, still answers anyone"] : HOW[key];
      tools[key] = { label: TOOLS[key], how: down && !checks.length ? "not tested" : how, where, down, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok && !c.known).length, known: checks.filter((c) => c.known).length, notTested: gaps, checks };
      onTool(key, tools[key]);
    }
  } finally { T.close(); }
  let before = {}; try { before = JSON.parse(readFileSync(RESULTS, "utf8")).tools ?? {}; } catch { /* first run */ }
  const out = { at: new Date().toISOString(), policy: createHash("sha256").update(readFileSync(POLICY_FILE)).digest("hex").slice(0, 12), people: who.source, tools: { ...before, ...tools } };
  mkdirSync(join(ROOT, "state"), { recursive: true }); writeFileSync(RESULTS + ".new", JSON.stringify(out)); renameSync(RESULTS + ".new", RESULTS);
  return out;
}
