// "Is this token good, and is it theirs?"  Asked by ClickHouse (http_authentication_servers in config.xml) at every request.
// It has no published port; only ClickHouse's compose network reaches it. It sees the policy and the public keys, and holds no secrets.
import { createServer } from "node:http";
import { person, verifier } from "../../storage/lib/signin.mjs";
import { AUDIENCES, chUser, testUser } from "../sqlpage/names.mjs";
const verify = verifier(AUDIENCES), TEST = process.env.ALLOW_TEST_TOKENS === "yes"; // tests make short-lived accounts of their own; the token must still be that person's
createServer(async (req, res) => {
  // ClickHouse sends "user:token" as Basic. 200 lets them in, anything else does not. The body stays empty: ClickHouse would read settings from it.
  const [user, ...rest] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":");
  let ok = false, why;
  try { const c = await verify(rest.join(":")); person(c); ok = chUser(c) === user || (TEST && testUser(c) === user); if (!ok) why = "the token belongs to somebody else"; } catch (e) { why = e.message; }
  if (!ok) console.log(JSON.stringify({ at: new Date().toISOString(), what: "refused", user: user.slice(0, 80), why }));
  res.writeHead(ok ? 200 : 401); res.end();
}).listen(8099, () => console.log("ready"));
