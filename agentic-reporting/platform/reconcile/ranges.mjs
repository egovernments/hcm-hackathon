// The date rules exist twice: app/catalogue/ranges.mjs for pages, services/export/exporter/ranges.py for files. This asks both the same questions.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { applyRange } from "../../app/catalogue/ranges.mjs";
import { ROOT } from "./lib/pack.mjs";

const PY = `import json,sys
sys.path.insert(0, sys.argv[1])
from exporter.ranges import apply_range
j = json.load(sys.stdin)
print(json.dumps([apply_range(q, r, (s["from"], s["to"]), j["periods"], c) for q, r, s, c in j["cases"]]))`;
const day = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
/** Every rule with every kind of question, for dates that touch the start and end of each cycle, the gaps and both sides of the campaign. */
export function cases(periods) {
  const out = [], asks = [{ kind: "value", measure: "treated" }, { kind: "points", measure: "x" }, { kind: "breakdown", measure: "places", dimension: "state" }, { kind: "breakdown", measure: "treated", dimension: "sync_status" }, { kind: "value", measure: "treated", filters: [{ dimension: "cycle", op: "eq", value: "Cycle 1" }, { dimension: "state", op: "eq", value: "A" }] }, {}];
  for (const c of [...new Set(periods.map((p) => p.campaign)), "None such"]) { const edge = [...new Set(periods.filter((p) => p.campaign === c).flatMap((p) => [day(p.from, -1), p.from, day(p.from, 1), p.to, day(p.to, 1)]))].sort(); if (!edge.length) edge.push("2026-01-01");
    for (const from of edge) for (const to of edge) if (from <= to) for (const rule of ["dates", "to-end", "end-day", "cycle", "none", undefined]) for (const q of asks) out.push([q, rule ?? null, { from, to }, c]); }
  return out;
}
export function rangesDiffer(home = join(ROOT, "services/export"), python = process.env.RECONCILE_PYTHON ?? "python3") {
  const { periods } = JSON.parse(readFileSync(join(ROOT, "app/catalogue/catalogue.json"), "utf8")), list = cases(periods);
  const theirs = JSON.parse(execFileSync(python, ["-B", "-c", PY, home], { input: JSON.stringify({ periods, cases: list }), maxBuffer: 1 << 28 }));
  const wrong = list.filter((c, i) => !isDeepStrictEqual(JSON.parse(JSON.stringify(applyRange(c[0], c[1], c[2], periods, c[3]))), theirs[i]));
  return { asked: list.length, wrong };
}
