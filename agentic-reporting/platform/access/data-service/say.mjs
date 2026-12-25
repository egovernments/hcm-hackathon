// What an answer says about its own limits. The numbers are already cut; this only labels them.
export const LEVELS = ["state", "lga", "ward", "facility", "community"];
const POSITIONS = "Exact positions of homes and visits are not shown to anyone. Show it by health facility or ward instead.";
/** Null for someone who sees their whole tenant. */
export function limitsOf(w, places) {
  if (w.places === "all") return null;
  const names = w.places.map((p) => LEVELS.filter((l) => p[l]).map((l) => p[l]).reverse().join(", ")), depth = Math.max(...w.places.map((p) => Math.max(...LEVELS.map((l, i) => p[l] ? i : -1))));
  const known = Object.fromEntries(LEVELS.map((l) => [l, new Set(w.places.map((p) => p[l]).filter(Boolean))]));
  for (const r of places) if (r.tenantid === w.rows && w.places.some((p) => Object.entries(p).every(([k, v]) => r[k] === v))) for (const l of LEVELS) if (r[l]) known[l].add(r[l]);
  return { label: names.join(" and "), names, depth, short: w.places.map((p) => p[LEVELS[depth]]).join(" and "), known };
}
const KEEPS = { eq: (v, x) => x === String([v].flat()[0]), in: (v, x) => [v].flat().map(String).includes(x), neq: (v, x) => x !== String([v].flat()[0]), not_in: (v, x) => ![v].flat().map(String).includes(x) };
/** Does a place filter leave none of the person's own places? Decided from their own places only: a name that exists elsewhere and one that doesn't exist get the same answer. */
export const outsideArea = (lim, q) => !!lim && Array.isArray(q?.filters) && q.filters.some((f) => LEVELS.includes(f?.dimension) && KEEPS[f.op] && ![...lim.known[f.dimension]].some((x) => KEEPS[f.op](f.value, x)));
export function sayLimits(answer, asked, lim, noPins = new Set()) {
  if (!answer?.results) return answer;
  // A map of homes or visits, for anyone: refused, and it says why, so a screen can show the reason instead of an empty map.
  for (const [k, a] of Object.entries(answer.results)) { const q = asked.queries?.[k]; if (!a.ok && q?.kind === "points" && noPins.has(q.entity)) answer.results[k] = { ok: false, kind: "refused", code: "POSITIONS_CLOSED", error: POSITIONS, reason: { code: "POSITIONS_CLOSED", text: POSITIONS } }; }
  if (!lim) return answer;
  for (const [k, a] of Object.entries(answer.results)) {
    if (!a.ok) continue;
    const q = asked.queries?.[k] ?? {}, above = (d) => { const i = d === "country" ? -1 : LEVELS.indexOf(d); return (d === "country" || i >= 0) && i < lim.depth; }, rows = a.data?.rows ?? [], none = !(a.data?.records?.length) && rows.every((r) => !r.count && (r.value === null || r.value === undefined || Number(r.value) === 0));
    a.limitedTo = { places: lim.names, text: `${lim.label} only` };
    if (above(q.dimension) || above(q.by)) { a.partOfPlace = true; for (const r of rows) { r.part = true; r.partText = `${lim.short} only`; } }
    if (a.describes) a.describes = `${a.describes.replace(/\.$/, "")}. Covers ${lim.label} only${a.partOfPlace ? ", so each larger place shown is just that part of it" : ""}.`;
    if (none && outsideArea(lim, q)) a.reason = { code: "OUTSIDE_AREA", text: "That isn't a place in your area." };
  }
  return answer;
}
