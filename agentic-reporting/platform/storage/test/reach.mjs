// How tests get to Keycloak's pages. People use its public address, behind GitHub; a script takes the private way that issuers.json names, and says which address it means.
// Before the move there is no private way in issuers.json, and nothing changes.   IDENTITY=folder: another sign-in, such as the rehearsal's (platform/identity.work)
import { readFileSync } from "node:fs"; import { join } from "node:path";
export const IDENTITY = process.env.IDENTITY ?? join(import.meta.dirname, "../../identity");
export function reach(u, o = {}) {
  const at = new URL(u), i = JSON.parse(readFileSync(join(IDENTITY, "issuers.json"), "utf8")).issuers.find((x) => x.privateUrl && new URL(x.issuer).origin === at.origin);
  if (!i) return fetch(u, o);
  return fetch(new URL(i.privateUrl).origin + at.pathname + at.search, { ...o, headers: { ...o.headers, "x-forwarded-host": at.host, "x-forwarded-proto": "https", "x-forwarded-port": "443" } });
}
