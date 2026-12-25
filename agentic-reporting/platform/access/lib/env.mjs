// Reads secrets from git-ignored files. Nothing here is ever printed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./policy.mjs";
export const envFile = (file) => !existsSync(file) ? {} : Object.fromEntries(readFileSync(file, "utf8").split("\n").filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^(['"])(.*)\1$/, "$2")]));
export const local = envFile(join(ROOT, ".env"));
export const scratch = () => ({ url: process.env.SCRATCH_CLICKHOUSE_URL ?? "http://127.0.0.1:18524", user: "hcm_setup", password: local.SCRATCH_PASSWORD });
