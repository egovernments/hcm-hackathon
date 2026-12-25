// The one name of each measure, and the one sentence for how far the data goes. Both are held against what every place says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./pack.mjs";

/** The catalogue's name is the one readers know: the report templates use it. */
export function catalogueNames(file = join(ROOT, "app/catalogue/catalogue.json")) {
  const { measures } = JSON.parse(readFileSync(file, "utf8")); return new Map((Array.isArray(measures) ? measures : Object.values(measures)).map((m) => [m.key, m.label]));
}
/** The names the Superset dashboards write on their charts. */
export async function supersetNames() { const { NAMES } = await import("../../superset-dashboards/dashboards.mjs"); return new Map(Object.entries(NAMES)); }

/** `places`: [{ name, names: Map(measure → name) }]. Case and a closing "(made up)" don't make another name. */
export function differ(one, places) {
  const flat = (s) => s.toLowerCase().replace(/ \(made up\)$/, "").trim(), out = [];
  for (const p of places) for (const [k, said] of p.names) if (one.has(k) && said && flat(said) !== flat(one.get(k))) out.push({ measure: k, name: one.get(k), place: p.name, says: said });
  return out;
}
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** { day, from, to } from the data service (UTC) → "Data up to 31 August 2026, 5 to 6 pm": the hour of the last visit, on the campaign's clock. */
export function dataUpTo(d, zone = "Africa/Lagos") {
  const date = (iso) => { const [y, m, x] = iso.split("-"); return `${+x} ${MONTH[m - 1]} ${y}`; };
  if (!d?.day) return null; if (!d.from) return `Data up to ${date(d.day)}`;
  const at = (ms) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone, dateStyle: "short", timeStyle: "short" }).format(new Date(ms)), start = Date.parse(`${d.from}Z`), a = at(start), b = at(start + 36e5);
  const h = (t) => +t.slice(11, 13), half = (n) => (n < 12 ? "am" : "pm"), say = (n) => n % 12 || 12, [x, y] = [h(a), h(b)];
  return `Data up to ${date(a.slice(0, 10))}, ${say(x)}${half(x) === half(y) ? "" : ` ${half(x)}`} to ${say(y)} ${half(y)}`;
}
