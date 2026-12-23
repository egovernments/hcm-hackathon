// The files service, the tasks service, the SQL page or the warehouse loader, run from a copy in a temporary folder, with stand-ins for what they talk to:
// Keycloak, the file store, DuckDB, ClickHouse and Superset. The access policy and our own code are the real ones, so a test needs no running service.
import { createServer, Server } from "node:http"; import { Server as Net } from "node:net";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join } from "node:path";

const HERE = join(import.meta.dirname, "../..");
const STAND_INS = {
  "identity/lib/node/index.mjs": `const T = globalThis.standIn;
    export class SignInError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
    export const load = (client) => ({ client, issuers: [{ tenant: "HCMDEMO", label: "Demo" }] }), trusted = () => [], createVerifier = () => () => null;
    export const createSignIn = () => ({ handle: async () => false, access: async ({ headers }) => { if (T.away) throw new SignInError(503, "unavailable", "The sign-in service is not answering.");
      const name = /^Bearer (\\S+)$/.exec(headers.authorization ?? "")?.[1] ?? /(?:^|; )who=([^;]+)/.exec(headers.cookie ?? "")?.[1]; return T.signedIn(name); } });`,
  "storage/lib/s3.mjs": `const T = globalThis.standIn, at = (b, k) => b + "/" + k;
    export const put = async (b, k, body) => { T.store.set(at(b, k), { body, at: Date.now() }); };
    export const head = async (b, k) => { const o = T.store.get(at(b, k)); return o ? { ContentLength: o.bytes ?? o.body.length, LastModified: o.at } : null; };
    export const getText = async (b, k) => { const o = T.store.get(at(b, k)); if (!o) throw Object.assign(new Error("no such key"), { name: "NoSuchKey" }); return String(o.body); };
    export const remove = async (b, k) => { T.store.delete(at(b, k)); };
    export async function* list(b, prefix) { for (const [k, o] of [...T.store]) if (k.startsWith(at(b, prefix))) yield { Key: k.slice(b.length + 1), LastModified: o.at }; }
    export const signGet = async (b, k, seconds, name) => { T.signed.push({ how: "get", at: at(b, k), seconds, name }); return "signed:get:" + at(b, k); };
    export const signPut = async (b, k, seconds, size) => { T.signed.push({ how: "put", at: at(b, k), seconds, size }); return "signed:put:" + at(b, k); };
    export const client = () => ({ send: async ({ i }) => { T.store.set(at(i.Bucket, i.Key), { ...T.store.get(decodeURI(i.CopySource)), at: Date.now() }); } });`,
  "storage/lib/duck.mjs": `const T = globalThis.standIn; export const lit = (s) => "'" + String(s).replaceAll("'", "''") + "'", id = (s) => '"' + s + '"';
    export const open = async () => { const ask = async (sql) => { T.duck.push(sql); const to = /TO 's3:\\/\\/([^']+)'/.exec(sql)?.[1]; if (to) T.store.set(to, { body: "copy", at: Date.now() }); return T.duckSays(sql); }; return { run: ask, rows: ask, interrupt() {}, close() {} }; };`,
  "storage/lib/superset.mjs": `const T = globalThis.standIn; export const connected = () => T.superset; export const toSuperset = async (x) => { T.sent.push(x); return { dataset: 1 }; };`,
  "storage/export.mjs": `import { appendFileSync } from "node:fs"; appendFileSync(new URL("state/remade", import.meta.url), "x");`,
  "storage/node_modules/@aws-sdk/client-s3/index.mjs": `export class CopyObjectCommand { constructor(i) { this.i = i; } }`,
  "storage/node_modules/@aws-sdk/client-s3/package.json": `{ "type": "module", "exports": "./index.mjs" }`,
};
const token = (name, aud) => `x.${Buffer.from(JSON.stringify({ aud, name })).toString("base64url")}.x`;
export const PEOPLE = { national: [["national"], ["*"]], state: [["state"], ["Zemebodor"]], "state-2": [["state"], ["Kelerizu"]], analyst: [["analyst"], ["Zemebodor"]], district: [["district"], ["Zemebodor/Belepim"]], supervisor: [["supervisor"], ["Zemebodor/Belepim/Triavizu"]], partner: [["partner"], ["Zemebodor"]], admin: [["admin"], []], "no-role": [[], ["Zemebodor"]] };

/** Copies the code, puts the stand-ins in, and returns what a test needs. `T` is what the stand-ins read and write. */
export async function copy() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hack-standin-"))), at = (...p) => join(dir, "platform", ...p), servers = [], timers = [], real = { listen: Net.prototype.listen, every: globalThis.setInterval, later: globalThis.setTimeout, argv: process.argv };
  const T = globalThis.standIn = { store: new Map(), signed: [], duck: [], sent: [], asked: [], superset: false, away: false, people: structuredClone(PEOPLE), audience: ["storage", "bridge"], duckSays: () => [{ n: 5, rows: 5, groups: 1 }], clickhouse: () => ({ data: [[5]] }), timers };
  T.signedIn = (name) => { const [tenant, user] = name?.includes("/") ? name.split("/") : ["HCMDEMO", name], p = T.people[user]; return p ? { token: token(name, T.audience), person: { sub: `sub-${user}`, id: `${tenant}.${user}`, tenant, username: user, name: user, roles: p[0], areas: p[1], campaigns: ["*"], expiresAt: Date.now() / 1000 + 300 } } : null; };
  for (const f of ["access/lib", "access/policy.yaml", "access/policy.schema.json", "storage/server.mjs", "storage/lib", "storage/web", "warehouse/load.mjs", "warehouse/ch.mjs", "warehouse/sqlpage"]) cpSync(join(HERE, f), at(f), { recursive: true });
  // The campaigns in the policy end one day, and access ends with them. The tests must not.
  const rules = at("access/policy.yaml"); writeFileSync(rules, readFileSync(rules, "utf8").replace(/last_day: "?\d{4}-\d\d-\d\d"?/g, 'last_day: "2099-12-31"'));
  symlinkSync(join(HERE, "access/node_modules"), at("access/node_modules"));
  for (const [f, text] of Object.entries(STAND_INS)) { mkdirSync(join(at(f), ".."), { recursive: true }); writeFileSync(at(f), text); }
  const ch = createServer(async (req, res) => { let sql = ""; for await (const b of req) sql += b; const ask = { sql, user: req.headers["x-clickhouse-user"], key: req.headers["x-clickhouse-key"], settings: Object.fromEntries(new URL(req.url, "http://x").searchParams) }; T.asked.push(ask);
    const a = await T.clickhouse(sql, ask); if (a?.fails) { res.writeHead(500, { "x-clickhouse-exception-code": String(a.code ?? 1) }); return res.end(`Code: ${a.code ?? 1}. DB::Exception: ${a.fails}`); } res.end(a === "" ? "" : typeof a === "string" ? a : JSON.stringify(a)); });
  await new Promise((r) => ch.listen(0, "127.0.0.1", r)); servers.push(ch); const CH_URL = `http://127.0.0.1:${ch.address().port}`;
  mkdirSync(at("storage/state"), { recursive: true });
  writeFileSync(at("storage/.env.clickhouse"), `CH_URL=${CH_URL}\nCH_UPLOADS_USER=uploads_loader\nCH_UPLOADS_PASSWORD=made-up\n`);
  writeFileSync(at("warehouse/.env"), `CH_URL=${CH_URL}\nCH_ADMIN_USER=admin\n`); writeFileSync(at("warehouse/.env.admin"), "CH_ADMIN_PASSWORD=made-up\n");
  const ports = {}, hosts = {};
  return { T, dir, at,
    /** Starts a service as `node FILE` would. It listens on this machine only, on free ports: `ports` says which. Work that repeats is kept in T.timers and runs when the test says so. */
    async start(file, env = {}) {
      Object.assign(process.env, env); process.argv = [process.argv[0], at(file)];
      Net.prototype.listen = function (port, host, done) { servers.push(this); hosts[port] = host; return real.listen.call(this, 0, "127.0.0.1", () => { ports[port] = this.address().port; done?.(); }); };
      globalThis.setInterval = (fn, ms) => { timers.push({ fn, ms }); return 0; }; globalThis.setTimeout = (fn, ms, ...a) => ms === 5000 ? 0 : real.later(fn, ms, ...a);
      try { await import(at(file)); while (!Object.keys(ports).length || servers.some((s) => !s.listening)) await new Promise((r) => real.later(r, 5)); } finally { Net.prototype.listen = real.listen; globalThis.setInterval = real.every; globalThis.setTimeout = real.later; process.argv = real.argv; }
    },
    /** One call as a person. `cookie: true` sends the browser's cookie instead of a token. */
    async call(port, who, path, { json, method, headers = {}, cookie } = {}) {
      const r = await fetch(`http://127.0.0.1:${ports[port]}${path}`, { redirect: "manual", method: method ?? (json === undefined ? "GET" : "POST"), body: json === undefined ? undefined : JSON.stringify(json), headers: { ...(who ? cookie ? { cookie: `who=${who}` } : { authorization: `Bearer ${who}` } : {}), ...(json === undefined ? {} : { "content-type": "application/json" }), ...headers } });
      const text = await r.text(); let j; try { j = JSON.parse(text); } catch {} return { status: r.status, j, text, to: r.headers.get("location"), code: j?.error?.code };
    },
    /** The address the service believes it has, or that of a neighbour on another port. */
    address: (port, like = port) => `http://${hosts[like]}:${port}`,
    lines: (f) => existsSync(at(f)) ? readFileSync(at(f), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [],
    /** Another policy for the running service, as if somebody had changed policy.yaml. */
    policy(change) { const f = at("access/policy.yaml"), was = readFileSync(f, "utf8"), now = change(was); if (now === was) throw new Error("the policy didn't change"); writeFileSync(f, now); return () => writeFileSync(f, was); },
    async stop() { for (const s of servers) if (s instanceof Server) { s.closeAllConnections(); s.close(); } rmSync(dir, { recursive: true, force: true }); } };
}
