// Puts a brought-in file into Superset as a dataset. Superset reads the file from SeaweedFS with its own key, which opens only the folder `superset/`.
// It signs in with an account of its own, from .env.superset (SUPERSET_USER, SUPERSET_PASSWORD), which Superset's owner has to give it.
// Without one, nothing is sent and the page says so. It never borrows another service's password.
import { existsSync, readFileSync } from "node:fs";
import { env } from "./s3.mjs";
import { Refused } from "./signin.mjs";
const URL_ = process.env.SUPERSET_URL ?? "http://127.0.0.1:8517", OWN = new URL("../.env.superset", import.meta.url), DB = "Files people sent (Parquet on SeaweedFS)";
const own = () => existsSync(OWN) ? Object.fromEntries(readFileSync(OWN, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) : null;
export const connected = () => !!own()?.SUPERSET_PASSWORD;
export async function toSuperset({ id, title, columns, plain, by }) {
  const account = own(); if (!account?.SUPERSET_PASSWORD) throw new Refused(503, "Superset is not connected to this page yet. It needs an account of its own.", "NOT_CONNECTED");
  const jar = {}; let token, csrf;
  const call = async (method, path, body) => {
    const r = await fetch(`${URL_}/api/v1${path}`, { method, signal: AbortSignal.timeout(60_000), headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(csrf ? { "x-csrftoken": csrf, referer: URL_ } : {}), cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body && JSON.stringify(body) })
      .catch(() => { throw new Refused(503, "Superset is not answering."); });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split(/=(.*)/s); jar[k] = v; }
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch {}
    if (!r.ok) throw Object.assign(new Refused(502, "Superset refused the file."), { detail: t.slice(0, 500), upstream: r.status });
    return j;
  };
  token = (await call("POST", "/security/login", { username: account.SUPERSET_USER, password: account.SUPERSET_PASSWORD, provider: "db", refresh: false })).access_token;
  csrf = (await call("GET", "/security/csrf_token/")).result;
  const find = async (what, col, v) => (await call("GET", `/${what}/?q=${encodeURIComponent(`(filters:!((col:${col},opr:eq,value:'${v.replaceAll("!", "!!").replaceAll("'", "!'")}')))`)}`)).result[0]?.id;
  const u = new URL(env.S3_ENDPOINT);
  const db = await find("database", "database_name", DB) ?? (await call("POST", "/database/", { database_name: DB, sqlalchemy_uri: "duckdb:///:memory:", expose_in_sqllab: false, allow_dml: false, allow_ctas: false, allow_cvas: false,
    // Superset encrypts masked_encrypted_extra, not extra, so the key goes there.
    extra: JSON.stringify({ engine_params: {} }),
    masked_encrypted_extra: JSON.stringify({ connect_args: { preload_extensions: ["httpfs"], config: { memory_limit: "700MB", threads: 4, s3_endpoint: u.host, s3_url_style: "path", s3_use_ssl: u.protocol === "https:", s3_region: "us-east-1", s3_access_key_id: env.S3_SUPERSET_KEY, s3_secret_access_key: env.S3_SUPERSET_SECRET } } }) })).id;
  const q = (s) => `"${s.replaceAll('"', '""')}"`, name = `${title} (${id.slice(0, 8)})`;
  const ds = await find("dataset", "table_name", name) ?? (await call("POST", "/dataset/", { database: db, table_name: name, sql: `SELECT ${columns.map(q).join(", ")} FROM read_parquet('s3://datasets/superset/${id}.parquet')` })).id;
  await call("PUT", `/dataset/${ds}`, { description: `${plain} Sent by ${by}.` });
  return { dataset: ds, url: `${URL_}/explore/?datasource_type=table&datasource_id=${ds}` };
}
