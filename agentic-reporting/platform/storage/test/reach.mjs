// How tests get to Keycloak's pages, and to which Keycloak: only a trial's, or one that somebody named. A running system's is never the default.
//   IDENTITY=folder: the sign-in to use, with its issuers.json. Without it, the folder beside this copy, if that is a trial's.
//   Live's, on purpose and with its owner's yes: SIGNIN_LIVE_OK=<today's date, such as 2026-12-24>.
// People use Keycloak's public address, behind GitHub; a script takes the private way that issuers.json names, and says which address it means.
import { readFileSync } from "node:fs"; import { join } from "node:path";
const BESIDE = join(import.meta.dirname, "../../identity"), issuers = (folder) => JSON.parse(readFileSync(join(folder, "issuers.json"), "utf8")).issuers;
export const today = () => new Date().toLocaleDateString("sv-SE");
/** A trial's Keycloak runs on this machine only, as this copy's does, or has a name ending in .test, which can never be a real address. Everything else counts as live. */
const trial = (list) => list.length > 0 && list.every((x) => { const { hostname: h } = new URL(x.issuer); return h.endsWith(".test") || h === "127.0.0.1" || h === "localhost"; });
/** The folder of the sign-in that this test may use. Otherwise it stops here, before anything is asked. */
export function identity(env = process.env, beside = BESIDE) {
  const folder = env.IDENTITY || beside; if (env.SIGNIN_LIVE_OK === today()) return folder;
  let list; try { list = issuers(folder); } catch { throw new Error(`Nothing was asked: there is no readable issuers.json in ${env.IDENTITY ? "the folder that IDENTITY names" : "the identity folder beside this copy"}. Set IDENTITY to the folder of a trial's sign-in.`); }
  if (!trial(list)) throw new Error(`Nothing was asked: ${env.IDENTITY ? "IDENTITY names" : "IDENTITY is not set, and beside this copy is"} live's sign-in. Set IDENTITY to the folder of a trial's sign-in. To use live's on purpose, and with its owner's yes, set SIGNIN_LIVE_OK to today's date.`);
  return folder;
}
export function reach(u, o = {}) {
  const at = new URL(u), i = issuers(identity()).find((x) => x.privateUrl && new URL(x.issuer).origin === at.origin);
  if (!i) return fetch(u, o);
  return fetch(new URL(i.privateUrl).origin + at.pathname + at.search, { ...o, headers: { ...o.headers, "x-forwarded-host": at.host, "x-forwarded-proto": "https", "x-forwarded-port": "443" } });
}
