// Real Keycloak tokens for the made-up people. Each run keeps one, so that a later run can try it after it has ended.
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { ROOT } from "../lib/policy.mjs";
const run = promisify(execFile), dir = join(ROOT, ".local"), kept = new Map();
const ends = (t) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).exp * 1000;
/** token(tenant, username) -> a fresh token. With { old: true }: one that has really ended, or null. */
export async function token(tenant, user, { old = false } = {}) {
  const f = join(dir, `old-${tenant}-${user}.jwt`);
  if (old) { const t = existsSync(f) ? readFileSync(f, "utf8").trim() : null; return t && ends(t) < Date.now() - 90_000 ? t : null; }
  const k = `${tenant} ${user}`;
  if (!kept.has(k) || ends(kept.get(k)) < Date.now() + 60_000) {
    const t = (await run(join(ROOT, "../identity/identity"), ["token", tenant, user], { timeout: 20_000 })).stdout.trim(); kept.set(k, t);
    if (!existsSync(f) || ends(readFileSync(f, "utf8").trim()) < Date.now() - 6 * 3600_000) { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(f, t, { mode: 0o600 }); chmodSync(f, 0o600); }
  }
  return kept.get(k);
}
