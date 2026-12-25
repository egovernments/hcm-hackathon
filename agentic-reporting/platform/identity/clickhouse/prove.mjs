// What ClickHouse 25.8 (free edition) can and cannot do with a Keycloak sign-in, tried on a throwaway server.
//   node clickhouse/prove.mjs      about 30 seconds; removes the container afterwards
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identity } from "../lib/node/test/browser.mjs";

const dir = mkdtempSync(join(tmpdir(), "hack-ch-")), box = "hack-identity-clickhouse-test", admin = randomBytes(16).toString("hex");
chmodSync(dir, 0o755);
writeFileSync(join(dir, "c.xml"), `<clickhouse><http_authentication_servers><keycloak_token><uri>http://signin:8080/</uri><connection_timeout_ms>1000</connection_timeout_ms><receive_timeout_ms>3000</receive_timeout_ms><send_timeout_ms>1000</send_timeout_ms><max_tries>1</max_tries></keycloak_token><with_settings><uri>http://settings:8080/</uri><max_tries>1</max_tries></with_settings></http_authentication_servers><custom_settings_prefixes>SQL_</custom_settings_prefixes></clickhouse>`);
const docker = (...a) => { let said; try { return execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { said = String(e.stderr).slice(0, 300); } throw new Error(`docker ${a[0]}: ${said}`); }; // never prints the command: it can hold a token
const here = new URL("..", import.meta.url).pathname, SIGNIN = "hack-identity-chsignin-test", SETTINGS = "hack-identity-chsettings-test", NET = "hack-identity-clickhouse-test";
const checks = () => docker("logs", SIGNIN).split("\n").filter((l) => l.startsWith("{")).length;
let bad = 0;
const say = (ok, what, got) => { bad += !ok; console.log(`${ok ? "ok  " : "FAIL"} ${what}${got === undefined ? "" : `: ${String(got).split("\n")[0].slice(0, 230)}`}`); };
try {
  docker("network", "create", NET);
  docker("run", "-d", "--name", SIGNIN, "--network", NET, "--network-alias", "signin", "--memory", "128m", "--read-only", "-u", "1000", "-e", "IDENTITY_ISSUERS=/identity/issuers.json", "-v", `${here}clickhouse:/identity/clickhouse:ro`, "-v", `${here}lib/node:/identity/lib/node:ro`, "-v", `${here}issuers.json:/identity/issuers.json:ro`, "node:22-bookworm-slim", "node", "/identity/clickhouse/authenticator.mjs");
  docker("run", "-d", "--name", SETTINGS, "--network", NET, "--network-alias", "settings", "--memory", "128m", "node:22-bookworm-slim", "node", "-e", `require("http").createServer((q,r)=>r.end(JSON.stringify({settings:{SQL_area:"'Belepim'"}}))).listen(8080)`);
  docker("run", "-d", "--name", box, "--network", NET, "--memory", "2g", "--cpus", "2", "-p", "127.0.0.1::8123", "-e", "CLICKHOUSE_USER=boss", "-e", `CLICKHOUSE_PASSWORD=${admin}`, "-e", "CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1", "-v", `${dir}/c.xml:/etc/clickhouse-server/config.d/t.xml:ro`, "clickhouse/clickhouse-server:25.8");
  const at = `http://${docker("port", box, "8123").split("\n")[0]}/`;
  const ask = async (user, password, sql, headers) => { const r = await fetch(at, { method: "POST", body: sql, headers: headers ?? { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` } }), t = (await r.text()).trim(); return { ok: r.ok, t }; };
  const boss = async (sql) => { const r = await ask("boss", admin, sql); if (!r.ok) throw new Error(`${sql}: ${r.t}`); return r.t; };
  for (let i = 0; ; i++) { try { if ((await fetch(`${at}ping`)).ok && (await ask("boss", admin, "SELECT 1")).ok) break; } catch { /* starting */ } if (i > 60) throw new Error("ClickHouse did not start"); await new Promise((r) => setTimeout(r, 500)); }
  console.log(`ClickHouse ${await boss("SELECT version()")}`);

  await boss("CREATE TABLE visits (tenantid String, lga String, n UInt32) ENGINE = Memory"); await boss("INSERT INTO visits VALUES ('ng.state','Belepim',10),('ng.state','Kelodor',20),('xx.other','Belepim',1000)");
  for (const r of ["hcm_hcmdemo_analyst", "hcm_hcmdemo_at_zemebodor", "hcm_hcmother_district", "hcm_hcmother_at_zemebodor_belepim"]) await boss(`CREATE ROLE ${r}`);
  for (const r of ["hcm_hcmdemo_analyst", "hcm_hcmother_district"]) await boss(`GRANT SELECT ON visits TO ${r}`);
  await boss("CREATE ROW POLICY a ON visits USING tenantid = 'ng.state' TO hcm_hcmdemo_at_zemebodor"); await boss("CREATE ROW POLICY b ON visits USING tenantid = 'xx.other' TO hcm_hcmother_at_zemebodor_belepim");
  const person = async (u, roles) => { await boss(`CREATE USER ${u} IDENTIFIED WITH http SERVER 'keycloak_token' SCHEME 'Basic' SETTINGS readonly = 2 CONST`); await boss(`GRANT ${roles} TO ${u}`); };
  await person("hcm_hcmdemo_analyst", "hcm_hcmdemo_analyst, hcm_hcmdemo_at_zemebodor"); // in ClickHouse, users and roles are separate name spaces
  await person("hcm_hcmother_district", "hcm_hcmother_district, hcm_hcmother_at_zemebodor_belepim");

  console.log("\nA. The Keycloak token as the password, checked over HTTP");
  const t = identity("token", "HCMDEMO", "analyst"), other = identity("token", "HCMOTHER", "district"), sum = "SELECT currentUser(), sum(n) FROM visits", A = "hcm_hcmdemo_analyst", O = "hcm_hcmother_district";
  let r = await ask(A, t, sum); say(r.ok && r.t === `${A}\t30`, "the analyst sees their tenant's rows", r.t);
  r = await ask(O, other, sum); say(r.ok && r.t === `${O}\t1000`, "the other tenant's officer sees theirs", r.t);
  r = await ask(A, other, sum); say(!r.ok, "somebody else's good token is refused", r.t);
  r = await ask(A, t.slice(0, -6) + "AAAAAA", sum); say(!r.ok, "a forged token is refused");
  r = await ask(A, "", sum); say(!r.ok, "an empty password is refused");
  r = await ask("hcm_hcmdemo_state", identity("token", "HCMDEMO", "state"), sum); say(!r.ok, "a good token without a user made beforehand is refused: this checks passwords, it does not create people");
  const n = checks(); for (let i = 0; i < 3; i++) await ask(A, t, "SELECT 1"); say(checks() - n === 3, "over HTTP every query asks again, so a token stops working when it expires", `${checks() - n} checks for 3 queries`);
  const q = [checks(), docker("exec", "-e", `CLICKHOUSE_PASSWORD=${t}`, box, "sh", "-c", `printf 'SELECT 1; SELECT 2; SELECT 3;' | clickhouse-client --user ${A} --multiquery`), checks()]; say(q[1] === "1\n2\n3" && q[2] - q[0] < 3, "the native client works too, but is checked per connection, so an open connection outlives its token", `${q[2] - q[0]} check(s) for 3 queries`);
  await boss("CREATE USER s IDENTIFIED WITH http SERVER 'with_settings' SCHEME 'Basic'");
  r = await ask("s", "x", "SELECT getSetting('SQL_area')"); say(r.ok, "the checker may also send settings, such as an area", r.t);
  r = await ask("s", "x", "SELECT getSetting('SQL_area') SETTINGS SQL_area = 'Kelodor'"); say(r.ok && /Kelodor/.test(r.t), "  but the person can overwrite such a setting, so never build row rules on it", r.t);
  await boss("REVOKE hcm_hcmdemo_at_zemebodor FROM hcm_hcmdemo_analyst"); r = await ask(A, t, sum); say(r.ok && r.t.endsWith("\t1030"), "DANGER: with the rows role gone they see EVERY tenant's rows. ClickHouse shows all rows to anyone no row rule applies to", r.t);
  await boss("CREATE ROW POLICY closed ON visits USING 0 TO ALL EXCEPT boss"); r = await ask(A, t, sum); say(r.ok && r.t.endsWith("\t0"), "  the cure is one rule for everyone, USING 0: now they see none", r.t);
  await boss("GRANT hcm_hcmdemo_at_zemebodor TO hcm_hcmdemo_analyst"); r = await ask(A, t, sum); say(r.t.endsWith("\t30"), "  and with the role given back, their own again", r.t);
  await boss("SYSTEM FLUSH LOGS"); const logged = await boss(`SELECT count() FROM system.query_log WHERE query NOT LIKE '%system.query_log%' AND position(toString(tuple(*)), '${t.split(".")[2].slice(0, 40)}') > 0`).catch((e) => e.message);
  say(logged === "0", "the token is not written to the query log", `${logged} rows with it`);
  docker("stop", "-t", "1", SIGNIN); r = await ask(A, t, sum); say(!r.ok, "when the checker is down nobody gets in", r.t);

  console.log("\nB. Short-lived users with a random password");
  await boss(`CREATE USER hcm_tmp IDENTIFIED WITH sha256_password BY 'x-${admin}' VALID UNTIL '${new Date(Date.now() + 5000).toISOString().slice(0, 19).replace("T", " ")}'`); await boss("GRANT hcm_hcmdemo_analyst, hcm_hcmdemo_at_zemebodor TO hcm_tmp");
  r = await ask("hcm_tmp", `x-${admin}`, sum); say(r.ok, "works for any tool that knows only user and password", r.t);
  await new Promise((x) => setTimeout(x, 6500)); r = await ask("hcm_tmp", `x-${admin}`, sum); say(!r.ok, "and ends by itself", r.t);

  console.log("\nC. A token directly, without a checker");
  r = await ask("boss", admin, "CREATE USER j IDENTIFIED WITH jwt"); say(!r.ok, "IDENTIFIED WITH jwt", r.t);
  r = await ask(null, null, "SELECT 1", { authorization: `Bearer ${t}` }); say(!r.ok, "Authorization: Bearer", r.t);
} finally {
  for (const x of [box, SIGNIN, SETTINGS]) try { docker("rm", "-fv", x); } catch { /* never started */ }
  try { docker("network", "rm", NET); } catch { /* never made */ }
  rmSync(dir, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} failed` : "\nall as described"); process.exit(bad ? 1 : 0);
