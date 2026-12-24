// Real tokens from both realms: does each say what the policy needs, and are bad ones refused?
import { claimsOf, resolve } from "../lib/policy.mjs";
import { createVerifier, trusted } from "../../identity/lib/node/index.mjs";
export async function testKeycloak({ P, people, broken, record, now, token, notTested, tries = false }) {
  const verify = createVerifier({ issuers: trusted(), audience: "access-console" }), closed = async (p, how, t) => { let code = null; try { await verify(t); } catch (e) { code = e.code ?? e.message; } record({ person: p, question: how, kind: "way round", want: "nothing", got: code ? `refused (${code})` : "accepted", ok: Boolean(code), why: code ? null : "it was accepted" }); };
  const line = (w) => w.ok ? `${w.role}, ${JSON.stringify(w.places)}, ${w.campaigns.length} campaigns` : `nothing (${w.code})`;
  for (const p of [...people, ...broken]) {
    const v = await verify(await token(p.tenant, p.username)), got = resolve(P, { tenant: v.tenant, preferred_username: v.username, realm_access: { roles: v.roles }, areas: v.areas, campaigns: v.campaigns }, { now }), want = resolve(P, claimsOf(p, p.tenant), { now });
    record({ person: p, question: "What their real token gives them", kind: "question", want: line(want), got: line(got), ok: line(want) === line(got), why: line(want) === line(got) ? null : "the token says something else than the list of people" });
  }
  if (!tries) return;
  const d = people.find((x) => x.username === "district" && x.tenant === "HCMDEMO"), t = await token("HCMDEMO", "district"), [h, c, s] = t.split("."), claims = JSON.parse(Buffer.from(c, "base64url")), pack = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  await closed(d, "Their token with the state role written in", `${h}.${pack({ ...claims, realm_access: { roles: ["state"] }, areas: ["Zemebodor"] })}.${s}`);
  await closed(d, "A token without a signature", `${pack({ alg: "none" })}.${c}.`);
  await closed(d, "A token that names the other tenant", `${h}.${pack({ ...claims, tenant: "HCMOTHER" })}.${s}`);
  const old = await token("HCMDEMO", "district", { old: true }); if (old) await closed(d, "An old token", old); else notTested("An old token", "no expired token was kept yet; run the test again in 10 minutes");
}
