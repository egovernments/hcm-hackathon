// Who opened what: one line with time, tenant, person id, what was done, ids of the things, refused or not. No names, no figures, nothing somebody typed.
// `must`: single records are being opened. Then every opening is noted, and it throws when it can't be, so that the caller shows nothing.
// An id with spaces goes in as encodeURIComponent makes it. Something that worked is noted once an hour for each person and thing, a refusal every time. One file a day, mode 600, kept 30 days.
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
const FILE = /^opened-(\d{4}-\d{2}-\d{2})\.jsonl$/, ID = /^[\w.:@%/-]{1,120}$/, DOES = new Set(["open", "change", "delete", "export"]);
export function openedLog(dir, { days = 30, now = () => Date.now() } = {}) {
  const seen = new Map(); let today = null, told = false;
  return function note({ tenant, person, what, things = [], refused = false, must = false }) {
    try {
      const t = now(), at = new Date(t).toISOString(), day = at.slice(0, 10), ids = things.map((x) => (ID.test(String(x)) ? String(x) : "not an id")); if (!DOES.has(what)) throw new Error("unknown kind");
      const key = JSON.stringify([tenant, person, what, ids]);
      if (!refused && !must) { if (t - (seen.get(key) ?? -Infinity) < 3600_000) return; if (seen.size > 5000) for (const [k, v] of seen) if (t - v >= 3600_000) seen.delete(k); seen.set(key, t); }
      if (day !== today) { for (const d of [dirname(dir), dir]) if (!existsSync(d)) mkdirSync(d, { mode: 0o700 }); /* not recursive: under /proc Node never comes back */ const last = new Date(t - days * 864e5).toISOString().slice(0, 10); for (const f of readdirSync(dir)) { const m = FILE.exec(f); if (m && m[1] < last) rmSync(join(dir, f)); } today = day; }
      appendFileSync(join(dir, `opened-${day}.jsonl`), JSON.stringify({ at, tenant, person, what, things: ids, refused }) + "\n", { mode: 0o600 });
    } catch (e) { if (must) throw e; if (!told) { told = true; console.error(`The log of who opened what can't be written: ${e.message}`); } }
  };
}
