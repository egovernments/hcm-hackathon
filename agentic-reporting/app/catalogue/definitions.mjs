// Writes definitions.json from the pack: each measure's one name, how it is written, and what it is made of. For programs that can't read the pack.
//   node definitions.mjs          writes it
//   node definitions.mjs --check  ends with 1 when the file isn't what the pack says today
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { percent, spokenPercent } from "./figures.mjs";

const here = import.meta.dirname, packs = join(here, "../packs/campaign"), FILE = join(here, "definitions.json");
const TRIED = [0.8519994632313473, 0.5085, 0.8505, 0.6996, 0.69949, 0.7, 0.9496, 0.95, 0.9997, 1, 1.0004, 1.0312, 0.0004, 0.0005, 0, -0.0568, 0.9, null];
export function define() {
  const YAML = createRequire(join(here, "../../platform/access/package.json"))("yaml"), pack = YAML.parse(readFileSync(join(packs, "pack.yaml"), "utf8")), { formats, empty } = JSON.parse(readFileSync(join(packs, "formats.json"), "utf8"));
  const said = JSON.parse(readFileSync(join(here, "catalogue.json"), "utf8")).measures, name = new Map((Array.isArray(said) ? said : Object.values(said)).map((m) => [m.key, m.label])); // the name readers see in the templates; the pack's own label only where the catalogue has none
  const measures = Object.fromEntries(pack.measures.map((m) => [m.key, { name: name.get(m.key) ?? m.label, format: m.format ?? "number", ...(m.derived && { formula: m.derived, parts: [...new Set(m.derived.match(/[a-z_][a-z0-9_]*/g))] }) }]));
  return { note: "Made by definitions.mjs: formulas from ../packs/campaign/pack.yaml, writing from formats.json beside it, names from catalogue.json. Don't edit: change those and run it again.", formats, empty, examples: TRIED.map((share) => ({ share, written: percent(share, empty.records), spoken: spokenPercent(share, empty.records) })), measures };
}
const text = () => JSON.stringify(define(), null, 1) + "\n";
if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes("--check")) writeFileSync(FILE, text());
  else if (readFileSync(FILE, "utf8") !== text()) { console.error("definitions.json is not what the pack says. Run: node app/catalogue/definitions.mjs"); process.exit(1); }
}
