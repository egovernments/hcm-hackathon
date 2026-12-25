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

/** What differs between Superset's saved measures and those made from the pack: not only the formula but also what people read, and the order. */
export function metricsDiffer(saved, made) {
  const read = (x) => new Map(Object.entries(x.datasets).flatMap(([d, y]) => y.metrics.map((m) => [`${d}, ${m.name}`, m]))), now = read(saved), due = read(made), SAYS = { formula: "formula", label: "name", description: "explanation", format: "number format" };
  const bad = [...new Set([...now.keys(), ...due.keys()])].flatMap((k) => { const a = now.get(k), b = due.get(k); return !a || !b ? [`${k}: only ${a ? "saved for Superset" : "made from the pack"}`] : Object.keys(SAYS).filter((f) => a[f] !== b[f]).map((f) => `${k}: Superset's saved ${SAYS[f]} is not the pack's`); });
  return bad.length || [...now.keys()].join() === [...due.keys()].join() ? bad : ["The saved measures stand in another order than the pack gives"];
}
/** `skipped` is a sentence when the formulas couldn't be compared because lenspack, another project, isn't here. That is neither a pass nor a difference. */
export function supersetFormulas(root = ROOT) {
  if (!existsSync(join(root, "lenspack"))) return { bad: [], skipped: "Superset's formulas not checked: lenspack isn't installed" };
  const dir = mkdtempSync(join(tmpdir(), "reconcile-")), fresh = join(dir, "metrics.json");
  try {
    const failed = run("platform/superset-dashboards/metrics.mjs", ["--out", fresh], root); if (failed) return { bad: [failed], skipped: null };
    return { bad: metricsDiffer(...[join(root, "platform/superset-dashboards/metrics.json"), fresh].map((f) => JSON.parse(readFileSync(f, "utf8")))), skipped: null };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
