// Who the people are: from Keycloak when it answers, else the file Keycloak was filled from. The source is always said.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, claimsOf, resolve } from "./policy.mjs";
import { livePeople } from "./tool-keycloak.mjs";

export const idOf = (p) => `${p.tenant}.${p.username}`;
function fromFiles(P) {
  const dir = join(ROOT, "../identity/tenants");
  return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).filter((t) => P.data.tenants[t.code]).flatMap((t) => t.people.map(({ username, name, roles, areas, campaigns }) => ({ tenant: t.code, username, name, roles, areas, campaigns })));
}
/** Only the made-up people of the demo: tests ask as them, never as a real person who signs in with GitHub. */
export const madeUp = (P, list) => { const known = new Set(fromFiles(P).map(idOf)); return list.filter((p) => known.has(idOf(p))); };
/** { source, live, people, broken }: `broken` are sign-ins the policy gives nothing, and why is in resolve(). */
export async function loadPeople(P, { live = true } = {}) {
  let all, source = "Keycloak", isLive = true;
  try { if (!live) throw new Error("not asked"); all = await livePeople(P); } catch (e) { all = fromFiles(P); isLive = false; source = `the demo file, because Keycloak ${live ? "didn't answer" : "wasn't asked"}`; }
  const ok = (p) => resolve(P, claimsOf(p, p.tenant)).ok;
  return { source, live: isLive, people: all.filter(ok), broken: all.filter((p) => !ok(p)) };
}
