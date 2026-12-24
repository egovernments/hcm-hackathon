// Words the engine doesn't have yet, in one file only we can read. Written before they are sent and with every change during a call, so they survive a crash.
// Not forced onto the disk each time: that held up the sound of all calls for up to a quarter of a second. A killed process loses nothing; a power cut may lose the last seconds.
// It never holds the person's sign-in: after a restart they are sent when that person opens the page again.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function makeUnsent(dir, { log = () => {} } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "unsent.json"); let calls = {};
  try { calls = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") { renameSync(file, `${file}.unreadable-${Date.now()}`); log("unsent_unreadable"); } }
  let last = JSON.stringify(calls);
  function write() {
    const now = JSON.stringify(calls); if (now === last) return true;
    try { writeFileSync(`${file}.new`, now, { mode: 0o600 }); renameSync(`${file}.new`, file); last = now; return true; } catch (e) { log("unsent_not_written", { code: e.code }); return false; }
  }
  return {
    set(id, { who, place, places, items }) { if (items.length) calls[id] = { who, place, places, at: calls[id]?.at ?? new Date().toISOString(), items }; else delete calls[id]; return write(); },
    done(id, key) { const c = calls[id]; if (!c) return; c.items = c.items.filter((i) => i.key !== key); if (!c.items.length) delete calls[id]; write(); },
    of: (who) => Object.entries(calls).filter(([, c]) => c.who === who).map(([id, c]) => ({ id, ...c })),
    get: (id) => calls[id] ?? null,
  };
}
