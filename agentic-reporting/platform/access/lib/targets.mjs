// Where each tool is, and the secrets to reach it. Read from the owners' git-ignored files; nothing is printed or copied.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { envFile, scratch } from "./env.mjs";
import { ROOT } from "./policy.mjs";
const plat = join(ROOT, "..");
export const warehouse = () => {
  const e = envFile(join(plat, "warehouse/.env")), a = envFile(join(plat, "warehouse/.env.admin"));
  return e.CH_URL && a.CH_ADMIN_PASSWORD ? { url: e.CH_URL, user: e.CH_ADMIN_USER, password: a.CH_ADMIN_PASSWORD, database: "campaign", tokenServer: "keycloak_token", profile: "person_limits", label: "ClickHouse (8524)", secretsFile: join(ROOT, ".local/clickhouse.json") } : null;
};
export const throwaway = () => ({ ...scratch(), database: "hcm", label: "ClickHouse (throwaway copy)", secretsFile: join(ROOT, ".local/scratch-ch.json") });
export const issuers = () => { const f = join(plat, "identity/issuers.json"); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")).issuers : []; };
export const oidc = (client) => { const f = join(plat, `identity/state/clients/${client}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null; };
// The two settings are for a rehearsal copy, and for the day Superset moves under a path: an address may end in one, such as /superset.
export const superset = () => { const f = process.env.HCM_SUPERSET_ADMIN_FILE ?? join(ROOT, "../../services/export/.secrets/superset_admin"); return existsSync(f) ? { url: (process.env.HCM_SUPERSET_URL ?? process.env.SUPERSET_URL ?? "http://127.0.0.1:8517").replace(/\/+$/, ""), user: "admin", password: readFileSync(f, "utf8").trim() } : null; };
