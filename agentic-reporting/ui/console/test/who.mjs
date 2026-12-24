// The made-up people of the tests, with real Keycloak tokens. Works the same before and after the demo menu ends: nothing here uses it.
//   node test/flow.mjs http://127.0.0.1:<port>     SHARE and IDENTITY name the services beside it. There is no default.
// For the rehearsal copy: SHARE=http://127.0.0.1:8555 node test/flow.mjs http://127.0.0.1:8545
// A token goes from the identity tool into a header only: never printed, stored or in an error.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const { SHARE, IDENTITY = join(import.meta.dirname, "../../../platform/identity/identity") } = process.env;
export const B = (process.argv[2]?.startsWith("http") && process.argv[2]) || process.env.BASE;
if (!B || !SHARE) { console.error("Nothing was started: name the services to test, SHARE=http://127.0.0.1:<port> and Report setup's address behind the command."); process.exit(2); }
export { SHARE };
const trial = /identity\.work/.test(IDENTITY), live = (u) => /:(8515|8540)\b/.test(u);
if (live(B) === trial || live(SHARE) === trial) throw new Error("Console, share and identity must all be live, or all be the rehearsal's copies."); // else a test would write where nobody expects it
if (!trial && process.env.LIVE !== "yes") throw new Error("These tests save, plan and send. On live only with LIVE=yes.");
const kept = new Map(), ids = new Map();
function token(who) {
  const k = kept.get(who); if (k && Date.now() - k.at < 180_000) return k.t;
  let t; try { t = execFileSync(IDENTITY, ["token", "HCMDEMO", who], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...(trial && { COMPOSE_PROJECT_NAME: "hack-identity-trial" }) } }).toString().trim(); } catch { throw new Error(`no token for ${who} from the identity tool`); }
  kept.set(who, { t, at: Date.now() }); return t;
}
export const as = (who) => ({ authorization: `Bearer ${token(who)}`, "x-app": "console-test" });
/** One request, as this person; as nobody when `who` is null. */
export async function at(base, who, path, body, method) {
  const r = await fetch(base + path, { method: method ?? (body ? "POST" : "GET"), headers: { ...(who && as(who)), ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }), t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, j };
}
export async function ok(...a) { const r = await at(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]}: ${r.status} ${JSON.stringify(r.j).slice(0, 300)}`); return r.j; }
/** Share's own id for this person: tenant and Keycloak id, not the username. */
export async function idOf(who) { if (!ids.has(who)) ids.set(who, (await ok(SHARE, who, "/me")).me.id); return ids.get(who); }
