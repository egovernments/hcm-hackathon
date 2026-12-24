// Several people run these tests at the same time, also from copies of a release. Another copy of the engine answers just like ours, so every run takes ports of its own.
import "../../../../services/share/test/people-list.mjs"; // a made-up list of names
import { createServer } from "node:net";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const FIRST = 18600, MANY = 100, CLAIMS = join(tmpdir(), "engine-test-ports"), mine = new Set();
process.on("exit", () => { for (const f of mine) rmSync(f, { force: true }); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/** Between "this port is free" and the engine listening on it, a second test could take the same one. So a test first claims the port with a file that holds its process number. */
function claim(port) {
  const file = join(CLAIMS, String(port)); mkdirSync(CLAIMS, { recursive: true });
  try { writeFileSync(file, String(process.pid), { flag: "wx" }); mine.add(file); return true; } catch (e) { if (e.code !== "EEXIST") throw e; }
  let pid = 0; try { pid = Number(readFileSync(file, "utf8")); } catch { return false; }
  if (pid && !alive(pid)) rmSync(file, { force: true }); // left behind by a killed test; free from the next look on
  return false;
}
/** A port of 127.0.0.1 between 18600 and 18699 that nobody uses at this moment. */
export async function pick() {
  const start = Math.floor(Math.random() * MANY);
  for (let i = 0; i < MANY; i++) {
    const port = FIRST + (start + i) % MANY; if (!claim(port)) continue;
    if (await new Promise((r) => { const s = createServer().once("error", () => r(false)).listen(port, "127.0.0.1", () => s.close(() => r(true))); })) return port;
  }
  throw new Error("No free port for this test.");
}
