// Plays Keycloak on 127.0.0.1: signs in whoever `me.user` is without asking, and gives out short tokens. Its keys are made anew each time.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const from = createRequire(new URL("../../identity/lib/node/index.mjs", import.meta.url)), { SignJWT, exportJWK, generateKeyPair } = await import(pathToFileURL(from.resolve("jose")).href);
export async function fakeKeycloak(port, file) {
  const issuer = `http://127.0.0.1:${port}/realms/TEST`, { publicKey, privateKey } = await generateKeyPair("RS256"), jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }, codes = new Map(), refresh = new Map();
  const me = { issuer, user: "supervisor-belozu", seconds: 300, down: false, ended: false, renewed: 0, tokens: [], out: new Set(), slow: 0 };
  const token = (claims, aud, typ) => new SignJWT({ typ, tenant: "HCMDEMO", preferred_username: claims.user, realm_access: { roles: ["supervisor"] }, areas: ["Zemebodor/Belepim/Belozu"], campaigns: ["*"], ...(claims.nonce && { nonce: claims.nonce }) }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(issuer).setSubject(claims.user).setAudience(aud).setIssuedAt().setExpirationTime(`${me.seconds}s`).sign(privateKey);
  const grant = async (c) => { const r = randomBytes(12).toString("hex"); refresh.set(r, c); const access = await token({ user: c.user }, ["call", "engine"], "Bearer"); me.tokens.push(access, r); return { access_token: access, token_type: "Bearer", expires_in: me.seconds, refresh_token: r, id_token: await token(c, "call", "ID") }; };
  const server = createServer(async (req, res) => {
    const u = new URL(req.url, issuer), what = u.pathname.slice("/realms/TEST".length), json = (s, o) => res.writeHead(s, { "content-type": "application/json" }).end(JSON.stringify(o)); if (me.down) return res.destroy();
    if (what === "/.well-known/openid-configuration") return json(200, { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/protocol/openid-connect/certs`, end_session_endpoint: `${issuer}/logout`, response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], code_challenge_methods_supported: ["S256"] });
    if (what === "/protocol/openid-connect/certs") return json(200, { keys: [jwk] });
    if (what === "/protocol/openid-connect/userinfo") { const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1]; if (me.slow) await new Promise((r) => setTimeout(r, me.slow)); const u2 = t && JSON.parse(Buffer.from(t.split(".")[1], "base64url")); return !u2 || me.ended || me.out.has(u2.sub) ? json(401, { error: "invalid_token" }) : json(200, { sub: u2.sub }); }
    if (what === "/auth") { const code = randomBytes(12).toString("hex"), q = u.searchParams; codes.set(code, { user: me.user, nonce: q.get("nonce"), challenge: q.get("code_challenge") }); return res.writeHead(302, { location: `${q.get("redirect_uri")}?${new URLSearchParams({ state: q.get("state"), code, iss: issuer })}` }).end(); }
    if (what === "/token") { const parts = []; for await (const b of req) parts.push(b); const f = new URLSearchParams(Buffer.concat(parts).toString());
      if (f.get("grant_type") === "refresh_token") { const c = refresh.get(f.get("refresh_token")); if (!c || me.ended || me.out.has(c.user)) return json(400, { error: "invalid_grant" }); me.renewed++; return json(200, await grant({ user: c.user })); }
      const c = codes.get(f.get("code")); codes.delete(f.get("code")); if (!c || createHash("sha256").update(f.get("code_verifier") ?? "").digest("base64url") !== c.challenge) return json(400, { error: "invalid_grant" }); return json(200, await grant(c)); }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r)); writeFileSync(file, JSON.stringify({ client: "call", issuers: [{ tenant: "HCMDEMO", dataTenant: "demo", label: "Test", issuer, clientSecret: "made-up" }] }), { mode: 0o600 });
  me.close = () => { server.closeAllConnections(); server.close(); }; return me;
}
