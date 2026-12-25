// ClickHouse asks this service one question at each sign-in: is this password a good Keycloak token for ClickHouse, and is it this user's?
// 200 lets them in; anything else does not. The body stays empty, because ClickHouse would read settings from it.
// Run it in a container beside ClickHouse (compose.example.yaml): this machine's firewall stops containers from reaching programs on the host.
import http from "node:http";
import { createVerifier, SignInError, trusted } from "../lib/node/index.mjs";

const verify = createVerifier({ issuers: trusted(), audience: process.env.AUDIENCE ?? "clickhouse" });
/** The ClickHouse user of a person. platform/access makes these users, with the same rule for the name. */
export const userOf = (p) => `hcm_${p.tenant.toLowerCase()}_${p.username}`;

http.createServer(async (req, res) => {
  if (req.url === "/healthz") return void res.end("ok");
  const [user, ...rest] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /i, ""), "base64").toString().split(":");
  let status = 401, why = "ok";
  try { if (userOf(await verify(rest.join(":"))) === user) status = 200; else why = "ANOTHER_PERSON"; } catch (e) { why = e instanceof SignInError ? e.code : "FAILED"; if (e.status === 503) status = 503; }
  console.log(JSON.stringify({ at: new Date().toISOString(), user: user.slice(0, 80), status, why })); // never the token
  res.writeHead(status).end();
}).listen(Number(process.env.PORT ?? 8080), "0.0.0.0"); // inside its own container; the port is not published
