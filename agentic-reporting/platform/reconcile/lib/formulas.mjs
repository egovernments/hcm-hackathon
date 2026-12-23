// Superset's saved formulas (metrics.json) against the ones the pack gives today. Its names are compared in names.mjs, its descriptions not at all.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT } from "./pack.mjs";

/** Runs one of our scripts; answers with its reason when it fails, in the line that names the error rather than Node's first one. */
export function run(file, args = [], root = ROOT) {
  try { execFileSync("node", [join(root, file), ...args], { stdio: "pipe" }); return null; }
  catch (e) { const lines = String(e.stderr || e.message).trim().split("\n"); return `${file}: ${lines.find((l) => /^\w*Error\b/.test(l)) ?? lines[0]}`; }
}

/** `skipped` is a sentence when the formulas couldn't be compared because lenspack, another project, isn't here. That is neither a pass nor a difference. */
export function supersetFormulas(root = ROOT) {
  if (!existsSync(join(root, "lenspack"))) return { bad: [], skipped: "Superset's formulas not checked: lenspack isn't installed" };
  const dir = mkdtempSync(join(tmpdir(), "reconcile-")), fresh = join(dir, "metrics.json");
  try {
    const failed = run("platform/superset-dashboards/metrics.mjs", ["--out", fresh], root); if (failed) return { bad: [failed], skipped: null };
    const read = (f) => new Map(Object.entries(JSON.parse(readFileSync(f, "utf8")).datasets).flatMap(([d, x]) => x.metrics.map((m) => [`${d}, ${m.name}`, m.formula])));
    const now = read(join(root, "platform/superset-dashboards/metrics.json")), due = read(fresh);
    return { bad: [...new Set([...now.keys(), ...due.keys()])].filter((k) => now.get(k) !== due.get(k)).map((k) => `${k}: Superset's saved formula is not the pack's`), skipped: null };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
