// The tools, from home/links.json. Each names one action of the access policy in `needs`; the policy says who may do it.
//   needs     the action. No `needs` = not on the signed-in page. An action the policy doesn't have = nobody
//   gate      the tool has no sign-in of its own: the port where the proxy asks the door first
//   enter     the tool has its own Keycloak sign-in: the path that starts it. No password is asked, because Keycloak already knows the person
//   tenants   whose data it holds: a list, or "separates" when the tool itself keeps tenants apart. Without it: nobody
//   cookies   the only cookies a tool behind the door receives
//   public    its address on a public name. Used only with PUBLIC_NAMES=yes
//   retired   true: not on any page, no gate, open to nobody. ./ports open demos takes it away again
import { readFileSync, statSync } from "node:fs";
import { canDo } from "../../access/lib/policy.mjs";
const FILE = process.env.LINKS ?? new URL("../../../home/links.json", import.meta.url);
let list, stamp;
export function tools() {
  const m = statSync(FILE).mtimeMs;
  if (m !== stamp) { list = JSON.parse(readFileSync(FILE, "utf8")).groups.flatMap((g) => g.items.filter((i) => i.needs && !i.retired).map((i) => ({ ...i, group: g.people_title ?? g.title }))); stamp = m; }
  return list;
}
// Whose data a tool holds. A tool that says nothing is open to nobody. "separates" is only for tools that read the person's own sign-in, so never for a gate.
const theirs = (person, { tenants, gate }) => (tenants === "separates" ? !gate : Array.isArray(tenants) && tenants.includes(person.tenant));
export const may = (P, person, tool) => person?.ok === true && theirs(person, tool) && canDo(P, person, tool.needs).ok;
/** Same machine, the tool's own port; or its public name, once people have moved there. */
export function address(tool, base, tenant) {
  const page = tool.page ?? "/", at = process.env.PUBLIC_NAMES === "yes" && tool.public || `${base.protocol}//${base.hostname}:${tool.gate ?? tool.port}`;
  return at + (tool.enter && tenant ? `${tool.enter}?${new URLSearchParams({ tenant, next: page })}` : page);
}
