// At most 4 voice calls at once and 60 minutes a day, whoever calls, and together for all call servers that use the same folder. The longest possible time is
// written down before a call starts and corrected at its end, so a crash counts as used up. If the record can't be read or written, no voice call starts. Typing isn't limited here.
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const LIMIT = { calls: 4, day: 60 * 60, call: 10 * 60, least: 60 };
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
export function makeLimits(dir, { limit = LIMIT, now = Date.now } = {}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "minutes.json"), lock = `${file}.lock`, mine = new Map(), today = () => new Date(now()).toISOString().slice(0, 10);
  /** open: the calls going on now, of every server. One whose server is gone doesn't hold a line. */
  const read = () => {
    let x; try { x = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; x = { day: today(), seconds: 0 }; }
    const open = x.open ?? {}; if (typeof x.day !== "string" || !Number.isFinite(x.seconds) || x.seconds < 0 || typeof open !== "object") throw new Error("The record of call minutes isn't readable.");
    return { day: today(), seconds: x.day === today() ? x.seconds : 0, open: Object.fromEntries(Object.entries(open).filter(([, pid]) => alive(pid))) };
  };
  // Not forced to the disk: that can take a quarter of a second, and the sound of a running call would wait. After a power cut the last call may be uncounted.
  const write = (x) => { writeFileSync(`${file}.new`, JSON.stringify(x), { mode: 0o600 }); renameSync(`${file}.new`, file); };
  /** One server at a time reads and writes. It takes milliseconds, so a lock older than 5 seconds was left by a crash. */
  function alone(what) {
    for (let i = 0; ; i++) {
      try { closeSync(openSync(lock, "wx", 0o600)); break; } catch (e) { if (e.code !== "EEXIST" || i > 200) throw e; try { if (Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { force: true }); } catch { /* just released */ } nap(5); }
    }
    try { return what(); } finally { rmSync(lock, { force: true }); }
  }
  return {
    /** -> { seconds } this call may last, or { refused: "busy" | "day" | "record" } */
    start(id) {
      try {
        return alone(() => {
          const x = read(); if (Object.keys(x.open).length >= limit.calls) return { refused: "busy" };
          const seconds = Math.min(limit.call, limit.day - x.seconds); if (seconds < limit.least) return { refused: "day" };
          write({ ...x, seconds: x.seconds + seconds, open: { ...x.open, [id]: process.pid } }); mine.set(id, { day: x.day, seconds, from: now() }); return { seconds };
        });
      } catch { return { refused: "record" }; }
    },
    end(id) {
      const c = mine.get(id); if (!c) return; mine.delete(id);
      const used = Math.min(c.seconds, Math.ceil((now() - c.from) / 1000));
      const done = () => alone(() => { const x = read(); delete x.open[id]; write({ ...x, seconds: x.day === c.day ? Math.max(0, x.seconds - c.seconds + used) : x.seconds }); });
      try { done(); } catch { setTimeout(() => { try { done(); } catch { /* stays counted in full; the line is free again after a restart */ } }, 1000).unref(); }
    },
    state() { try { const x = read(); const n = Object.keys(x.open).length; return { free: Math.max(0, limit.calls - n), idle: n === 0, seconds_left: Math.max(0, limit.day - x.seconds) }; } catch { return { free: 0, idle: false, seconds_left: 0 }; } },
  };
}
