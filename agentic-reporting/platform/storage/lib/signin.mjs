// Who is asking (platform/identity's library) and what the policy lets them do (platform/access). Nothing is decided here.
import { statSync } from "node:fs";
import { join } from "node:path";
import { createSignIn, createVerifier, load, SignInError, trusted } from "../../identity/lib/node/index.mjs";
import { loadPolicy, resolve } from "../../access/lib/policy.mjs";

export class Refused extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const FILE = join(import.meta.dirname, "../../access/policy.yaml");
let P, stamp;
// The policy's own code and schema are read once, at the start. When they change, a service has to start again to read the policy the new way
// (systemd and Docker do that). Until then it lets nobody in, rather than read a new policy with old rules.
const CODE = ["lib/policy.mjs", "policy.schema.json"].map((f) => join(FILE, "..", f)), age = () => CODE.map((f) => statSync(f).mtimeMs).join(), born = age();
/** The current policy, read again when the file changes. If it is broken, nobody gets in. */
export function policy() {
  if (process.env.SERVICE === "yes" && age() !== born) { setTimeout(() => process.exit(75), 200); throw new Refused(503, "The access policy has just changed. Try again in a few seconds."); }
  const m = statSync(FILE).mtimeMs;
  if (m !== stamp || !P) { P = null; try { P = loadPolicy(); stamp = m; } catch (e) { console.error(e.message); throw new Refused(503, "The access policy can't be read right now, so nobody has access."); } }
  return P;
}
/** The signed-in person -> what the policy says, or a refusal in plain words. */
export function person(p) {
  const who = resolve(policy(), { tenant: p.tenant, preferred_username: p.username, realm_access: { roles: p.roles }, areas: p.areas, campaigns: p.campaigns });
  if (!who.ok) throw new Refused(403, who.text, who.code);
  return { ...who, id: p.id, name: p.name };
}
export const asRefusal = (e) => e instanceof SignInError ? new Refused(e.status, e.message, e.code) : e;
export const verifier = (audience) => createVerifier({ issuers: trusted(), audience });
/** `baseUrl` is the address registered in Keycloak. */
export function browser({ client, baseUrl, audience }) {
  const c = load(client), s = createSignIn({ client: c, baseUrl, audience });
  return { tenants: c.issuers.map((i) => ({ tenant: i.tenant, label: i.label })), handle: (req, res) => s.handle(req, res).catch((e) => { throw asRefusal(e); }),
    // web.mjs has already checked that a change comes from our own page, so the library is asked as for a read.
    current: (req) => s.access({ headers: req.headers, method: "GET" }).catch((e) => { throw asRefusal(e); }) };
}
