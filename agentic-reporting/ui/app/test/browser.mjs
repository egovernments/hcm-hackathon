// lenspack's playwright, with whichever cached headless browser is newest (its exact build may not be cached).
import { createRequire } from "node:module"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
/** Looked up only when a browser is opened: a test that is refused its address must say so, also on a machine without playwright. */
export function launch(o = {}) {
  const { chromium } = createRequire(process.env.PLAYWRIGHT ?? new URL("../../../lenspack/package.json", import.meta.url))("playwright");
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), ".cache/ms-playwright"), builds = fs.readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse().flatMap((d) => fs.readdirSync(path.join(cache, d)).map((s) => path.join(cache, d, s)));
  return chromium.launch({ executablePath: builds.flatMap((d) => ["chrome-headless-shell", "headless_shell"].map((f) => path.join(d, f))).find((f) => fs.existsSync(f)), ...o });
}
