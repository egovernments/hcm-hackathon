// For the sign-in tests: tokens signed with a throwaway key, a made-up issuer and a made-up Keycloak.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createVerifier } from "../../../platform/identity/lib/node/index.mjs";
import { setup } from "./helpers.mjs";
const { SignJWT, exportJWK, generateKeyPair } = createRequire(new URL("../../../platform/identity/lib/node/index.mjs", import.meta.url))("jose");

export const good = await generateKeyPair("RS256"), forged = await generateKeyPair("RS256");
export const keys = createServer(async (_, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ keys: [{ ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" }] })); });
await new Promise((ok) => keys.listen(0, "127.0.0.1", ok)); keys.unref();
export const ISS = (t) => `http://sign-in.test/realms/${t}`, jwksUri = `http://127.0.0.1:${keys.address().port}/`;
export const issuers = [["HCMDEMO", "ng.state"], ["HCMOTHER", "xx.other"]].map(([tenant, dataTenant]) => ({ tenant, dataTenant, issuer: ISS(tenant), jwksUri }));

export const PEOPLE = {
  national: [["national"], ["*"]], state: [["state"], ["Zemebodor"]], district: [["district"], ["Zemebodor/Belepim"]], "district-2": [["district"], ["Zemebodor/Kelodor"]],
  supervisor: [["supervisor"], ["Zemebodor/Belepim/Triavizu"]], partner: [["partner"], ["Zemebodor"]], analyst: [["analyst"], ["Zemebodor"]], admin: [["admin"], []],
};
/** A made-up Keycloak: `people` is what it would say now, whatever older tokens claim. */
export function world() {
  const now = {}; for (const [t, dataTenant] of [["HCMDEMO", "ng.state"], ["HCMOTHER", "xx.other"]]) now[t] = Object.entries(PEOPLE).map(([username, [roles, areas]]) => ({ tenant: t, dataTenant, sub: `${t}-${username}-sub`, username, email: `${username}@example.org`, roles, areas, campaigns: ["*"] }));
  const w = { now, down: false, asked: 0, of: (u, t = "HCMDEMO") => now[t].find((p) => p.username === u) };
  w.people = async (t) => { w.asked++; if (w.down) throw new Error("connection refused"); return structuredClone(now[t]); };
  w.people.one = async (t, sub) => { if (w.down || w.downForOne) throw new Error("connection refused"); return structuredClone(now[t].find((p) => p.sub === sub) ?? null); };
  w.token = async (username, { tenant = "HCMDEMO", key = good.privateKey, iss = ISS(tenant), age = 0, aud = ["share"], without = [], alg = "RS256", ...claims } = {}) => {
    const p = w.of(username, tenant), t = Math.floor(Date.now() / 1000) - age;
    const c = { typ: "Bearer", preferred_username: username, email: p.email, realm_access: { roles: p.roles }, tenant, areas: p.areas, campaigns: p.campaigns, ...claims };
    for (const k of without) delete c[k];
    return { token: await new SignJWT(c).setProtectedHeader({ alg, kid: "k1" }).setIssuer(iss).setSubject(p.sub).setAudience(aud).setIssuedAt(t).setExpirationTime(t + 600).sign(key) };
  };
  return w;
}
export const verify = createVerifier({ issuers, audience: "share" });
export async function start(t, over = {}) { const w = world(), s = await setup({ signIn: "both", verify, people: w.people, ...over }); t.after(s.stop); return { w, s, me: (who) => s.call(who, "GET", "/me") }; }
export const WHEN = { type: "daily", time: "07:00" };
