// Proposals and the record of who did what. One small file each; the record is only ever added to.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../lib/policy.mjs";
export function openStore(dir = process.env.ACCESS_STATE ?? join(ROOT, "state")) {
  mkdirSync(dir, { recursive: true }); const f = join(dir, "changes.json"), log = join(dir, "audit.jsonl");
  const list = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : [];
  const save = () => { writeFileSync(f + ".new", JSON.stringify(list, null, 1), { mode: 0o600 }); renameSync(f + ".new", f); };
  return { list, save, audit: (who, what, more = {}) => appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), who, what, ...more }) + "\n", { mode: 0o600 }), history: () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).slice(-200).map((l) => JSON.parse(l)).reverse() : [] };
}
