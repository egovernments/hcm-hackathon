// A list of places with a problem may rightly be empty. Then it says "None." and why, and not "no records". The words are in services/export/empty-lists.json,
// which the files (exporter/nothing.py) read too, so the page and the files say the same.
import { readFileSync } from "node:fs";

let rules = null; const read = () => rules ??= JSON.parse(readFileSync(new URL("../../../services/export/empty-lists.json", import.meta.url), "utf8"));
/** For a list limited to one status of its places: what it says when it is rightly empty, and the question that shows whether these places have figures at all. Otherwise null. `q` holds every filter, the report's too. */
export function rightly(q, place) {
  if (q?.kind !== "breakdown") return null; let r; try { r = read(); } catch { return null; }
  const on = (f) => r.dimensions.includes(f.dimension), own = (q.filters ?? []).filter(on); if (own.length !== 1 || !["eq", "in", undefined].includes(own[0].op)) return null;
  const v = [own[0].value].flat().map(String), same = (l) => l.length === v.length && l.every((x) => v.includes(x));
  const { compute, share, other, sortBy, ...rest } = q; // eslint-disable-line no-unused-vars
  return { say: (r.words.find((w) => same(w.values))?.say ?? r.other).replace("{place}", place).replace("{values}", v.map((x) => x.toLowerCase()).join(" or ")), ask: { ...rest, sort: "desc", limit: 2, filters: q.filters.filter((f) => !on(f)) } };
}
/** Only when the same places do have figures without the status. An area that sent nothing has not done well. */
export const some = (rows) => (rows ?? []).some((r) => typeof r.value === "number" && r.value > 0);
