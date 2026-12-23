// A time limit for our own code, on a machine that may be busy with other things.
// A try passes by the clock alone, so a timer or a line in our code always counts. If the clock says too long, Linux tells how long this process was ready to work and got no core
// (second figure in schedstat, in ns, main thread). Too long even without that: our fault, and the test fails at once. Otherwise the machine may have been the reason, and it is measured again.
// That time isn't simply taken off: while a timer of ours runs, the process can be waiting for a core as well, and the timer would vanish from the figure.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadavg } from "node:os";

const noCore = () => { try { return Number(readFileSync("/proc/self/schedstat", "utf8").split(" ")[1]) / 1e6 || 0; } catch { return 0; } }; // where the system doesn't say, every miss is a fault
/** `work({ after, start })` sets everything up, calls start() where the time begins and what that returns where it ends. `after(f)`: f runs at the end of each try. */
export async function within(limit, t, work, tries = 5) {
  for (let n = 1; n <= tries; n++) {
    const ends = []; let took;
    const start = () => { const began = performance.now(), before = noCore(); return () => { const clock = performance.now() - began; took = { clock: Math.round(clock), without: Math.round(noCore() - before) }; }; };
    try { await work({ after: (f) => ends.push(f), start }); } finally { for (const f of ends) await f(); }
    assert.ok(took, "the time was measured"); const said = `${took.clock} ms, ${took.without} ms of them without a core, load ${loadavg()[0].toFixed(0)}`; t.diagnostic(`try ${n}: ${said}`);
    if (took.clock < limit) return;
    assert.ok(took.clock - took.without < limit, `too slow, and not because of the machine: ${said}`);
  }
  assert.fail(`not within ${limit} ms in ${tries} tries; the machine was busy each time, so repeat it on a quieter one before it counts as a fault`);
}
