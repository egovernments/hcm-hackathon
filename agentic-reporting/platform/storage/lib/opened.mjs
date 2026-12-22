// Who opened what: one line for each thing somebody opened or was refused. The same form in all our tools.
// Time, tenant, person id, what, the thing's id, refused or not. No names, no figures, nothing somebody typed. One file for each day, mode 600, kept 30 days.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs"; import { join } from "node:path";
const DAYS = 30, FILE = /^opened-(\d{4}-\d\d-\d\d)\.jsonl$/;
/** `dir`: the tool's own folder. `quiet`: successes of the same person, what and thing are written once in this time (ms); refusals always. `now` is for tests. */
export function opened(dir, { quiet = 0, now = () => Date.now() } = {}) {
  const last = new Map(); let day;
  const tidy = (t) => { for (const f of readdirSync(dir)) { const d = FILE.exec(f)?.[1]; if (d && Date.parse(d) < t - DAYS * 86400_000) rmSync(join(dir, f)); } };
  return (person, what, thing, refused = false) => {
    try {
      const t = now(), at = new Date(t).toISOString(), today = at.slice(0, 10), key = [person, what, thing].join("\n");
      if (day !== today) { mkdirSync(dir, { recursive: true, mode: 0o700 }); tidy(t); day = today; }
      if (!refused && quiet) { if (t - (last.get(key) ?? -Infinity) < quiet) return; if (last.size > 5000) last.clear(); last.set(key, t); }
      const id = String(thing ?? "").replace(/[^\w.:/-]/g, "").slice(0, 80), file = join(dir, `opened-${today}.jsonl`);
      appendFileSync(file, JSON.stringify({ at, tenant: String(person).split(".")[0], person, what, thing: id, refused }) + "\n", { mode: 0o600 }); chmodSync(file, 0o600);
    } catch (e) { console.error("who opened what can't be written:", e.message); } // never a reason to stop somebody's work
  };
}
