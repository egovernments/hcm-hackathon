// Places are paths: state/district/ward. "*" is the whole campaign.
export const EVERYWHERE = "*";
export const LEVELS = { country: 0, state: 1, district: 2, ward: 3 };

/** The part of a place at one level, or null when the place is wider than that. */
export function placeAt(place, level) {
  if (level === "country") return EVERYWHERE;
  const parts = typeof place === "string" && place !== EVERYWHERE ? place.split("/") : [], n = LEVELS[level];
  return n && parts.length >= n && parts.every(Boolean) ? parts.slice(0, n).join("/") : null;
}
/** Is `place` the area itself, or inside it? Part by part, so "A/Bel" doesn't hold "A/Belozu". */
export function inside(area, place) {
  if (!area || !place) return false;
  if (area === EVERYWHERE) return true;
  return place === area || place.startsWith(`${area}/`);
}
