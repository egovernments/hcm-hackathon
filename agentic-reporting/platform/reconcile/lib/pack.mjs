// The pack, app/packs/campaign/pack.yaml, is where every measure is defined. This reads it; no measure is written down here.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

export const ROOT = join(import.meta.dirname, "../../..");
export const need = createRequire(join(ROOT, "platform/access/package.json"));
const YAML = need("yaml");

export function readPack(file = join(ROOT, "app/packs/campaign/pack.yaml")) {
  const p = YAML.parse(readFileSync(file, "utf8"));
  return { ...p, measure: Object.fromEntries(p.measures.map((m) => [m.key, m])) };
}

/** The measures a derived one is made of, such as treated_in_coverage and target. */
export const partsOf = (m) => [...new Set(m.derived.match(/[a-z_][a-z0-9_]*/g))];

/** A derived measure from its parts. A part without a value, or a division by nothing, leaves it empty, never 0. */
export function work(derived, values) {
  if (!/^[\w\s+\-*/().]+$/.test(derived) || (derived.match(/[a-z_]\w*/gi) ?? []).some((w) => !Object.hasOwn(values, w))) throw new Error(`can't work out "${derived}"`);
  const names = Object.keys(values), given = Object.values(values);
  if (given.some((v) => v === null || v === undefined)) return null;
  const v = Number(new Function(...names, `return ${derived}`)(...given));
  return Number.isFinite(v) ? v : null;
}
