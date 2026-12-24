// Who is calling. demo: a made-up person chosen on the page, which protects nothing. token: a real sign-in with Keycloak, by the library in platform/identity.
// `proof` is what the browser holds: a cookie, never a token. For each request to the engine it is turned into headers, so a sign-in is renewed whenever it is needed.
const TENANT = "HCMDEMO"; // only our own organisation, like the engine
const read = (req, name) => String(req.headers.cookie ?? "").split(/; */).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || null;

export async function makePeople({ mode = "demo", baseUrl = null, open = [] }) {
  if (!["demo", "token"].includes(mode)) throw new Error("CALL_SIGN_IN is demo or token.");
  // Reports from the public name go into the real engine, so there nobody may choose who they are.
  if (open.length && mode !== "token") throw new Error("CALL_PUBLIC_HOSTS needs CALL_SIGN_IN=token.");
  if (mode === "demo") return { mode, proof: (req) => read(req, "engine_person"), headers: async (proof) => ({ cookie: `engine_person=${proof}` }), still: async () => "yes", handle: async () => false };
  if (!baseUrl) throw new Error("CALL_SIGN_IN=token needs CALL_BASE_URL, the address people open.");
  const { createSignIn, load } = await import("../../identity/lib/node/index.mjs"), base = new URL(baseUrl), file = load("call"), client = { ...file, issuers: file.issuers.filter((i) => i.tenant === TENANT) }; if (!client.issuers.length) throw new Error(`The client "call" has no sign-in for ${TENANT}.`);
  const signIn = createSignIn({ client, baseUrl });
  const NAME = `hcm_${client.client}_${base.port || (base.protocol === "https:" ? 443 : 80)}`; // as the library names it
  return {
    mode, proof: (req) => read(req, NAME),
    /** -> headers, or null when the sign-in has ended. Throws when Keycloak can't be asked. */
    async headers(proof) { const a = await signIn.access({ method: "GET", headers: { cookie: `${NAME}=${proof}` } }); return a ? { authorization: `Bearer ${a.token}` } : null; },
    /** Is this person still signed in? "yes", "no", or "unknown" while Keycloak doesn't answer. Somebody who signed out in another tool is "no" within 3 seconds. */
    async still(proof) { if (!proof) return "no"; try { return (await this.headers(proof)) ? "yes" : "no"; } catch (e) { return e?.status === 401 ? "no" : "unknown"; } },
    /** /auth/login, /auth/callback, /auth/logout, and /auth/me: who is signed in, 401 if nobody. */
    async handle(req, res) {
      const path = req.url.split("?")[0]; if (!["/auth/login", "/auth/callback", "/auth/logout", "/auth/me"].includes(path)) return false;
      if (req.headers.host !== base.host) { res.writeHead(302, { location: new URL(req.url, base).origin === base.origin ? new URL(req.url, base).href : base.href, "cache-control": "no-store" }).end(); return true; }
      return signIn.handle(req, res);
    },
  };
}
