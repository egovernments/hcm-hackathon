// Are the access owner's rules (roles, datasets, row rules) on in this Superset, exactly as compiled today? Used by switch.py before Keycloak sign-in is turned on.
//   node rules.mjs <address> <admin password file> [apply]      exit code 1 when something differs. `apply` puts it right
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// ACCESS_DIR: another copy of platform/access, so that a rehearsal isn't upset by a policy change half way.
const at = (f) => import(new URL(f, process.env.ACCESS_DIR ? `file://${process.env.ACCESS_DIR}/lib/` : new URL("../../access/lib/", import.meta.url)));
const [{ loadPeople }, { loadPolicy }, { openData }, { supersetTool }] = await Promise.all(["people.mjs", "policy.mjs", "duck-source.mjs", "tool-superset.mjs"].map(at));

const [url, file, apply] = process.argv.slice(2), real = url === (process.env.SUPERSET_URL ?? "http://127.0.0.1:8517");
if (!file || (apply && apply !== "apply")) { console.error("Usage: node rules.mjs <address> <admin password file> [apply]"); process.exit(2); }
if (apply && real) { console.error("For the real Superset use the access owner's own command: ./access apply --tool superset"); process.exit(2); }
if (process.env.ACCESS_DIR && real) { console.error("ACCESS_DIR is for rehearsals only."); process.exit(2); }
const P = loadPolicy(), who = await loadPeople(P), d = await openData(), dir = mkdtempSync(join(tmpdir(), "hcm-rules-")); let left = [];
if (!who.live) { console.error("Keycloak doesn't answer, so it isn't known who should have what."); process.exit(1); }
try {
  // Passwords of the test sign-ins made on a copy go to a throwaway file, never into the access owner's.
  const tool = await supersetTool(P, { url, user: "admin", password: readFileSync(file, "utf8").trim(), tables: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((x) => x.name)])), partnerAll: d.all, secretsFile: join(dir, "s.json") });
  let plan = await tool.plan(who.people); const differ = () => plan.changes.filter((c) => c.do !== "report");
  if (apply && differ().length) { console.log(`   ${differ().length} rules put right`); await tool.apply(differ()); plan = await tool.plan(who.people); }
  // Test sign-ins aren't rules. A dataset or role someone opened by hand is reported, and counts.
  left = plan.changes.filter((c) => c.kind !== "user").map((c) => c.plain ?? c.id); left.push(...plan.notes.filter((n) => /by hand/.test(n)));
  console.log(left.length ? `${left.length} rules differ, such as:\n   - ${left.slice(0, 5).join("\n   - ")}` : `   all ${plan.total} roles, datasets and row rules are as compiled`);
} finally { d.close(); rmSync(dir, { recursive: true, force: true }); }
process.exit(left.length ? 1 : 0);
