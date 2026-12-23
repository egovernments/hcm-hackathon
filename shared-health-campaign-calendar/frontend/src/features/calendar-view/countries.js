/**
 * Countries for the globe and the country filter.
 *
 * The world outline is public/world-110m.json (Natural Earth 1:110m, public domain), with an ISO 3166
 * alpha-3 code and an English name per country. The calendar service names a campaign's country by a
 * lower-case key made from the country name ("nigeria"); sample data uses alpha-3 codes ("NGA").
 * Both are matched here.
 */
import { geoCentroid } from "d3-geo";
import { BASENAME } from "../../config/appConfig";
import { masterData } from "../../config/masterData";

let worldPromise = null;

/** Loads the world outline once. */
export const loadWorld = (fetchJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))) => {
  if (!worldPromise) {
    worldPromise = fetchJson(`${BASENAME}/world-110m.json`)
      .then((json) => json.features || [])
      .catch((error) => {
        worldPromise = null;
        throw error;
      });
  }
  return worldPromise;
};

/** Same normalising as the calendar service's AreaNames.nameKey. */
export const nameKey = (name) =>
  String(name || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

// Official or common names that differ from the map's short names (master-data Countries aliases).
const ALIASES = Object.fromEntries(masterData.Countries.flatMap((c) => c.aliases.map((name) => [nameKey(name), c.code])));

/**
 * Builds a resolver from the world features: key → { key, code, name, lat, lng } or a fallback
 * with the key's own name and no position when the country is not on the map.
 */
export const countryResolver = (features = []) => {
  const byCode = new Map();
  const byName = new Map();
  features.forEach((f) => {
    const [lng, lat] = geoCentroid(f);
    const entry = { code: f.properties.iso, name: f.properties.name, lat, lng };
    byCode.set(entry.code, entry);
    byName.set(nameKey(entry.name), entry);
  });
  return (key) => {
    const raw = String(key || "").trim();
    const hit = byCode.get(raw.toUpperCase()) || byName.get(nameKey(raw)) || byCode.get(ALIASES[nameKey(raw)]);
    if (hit) return { key: raw, ...hit };
    const name = nameKey(raw).replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
    return { key: raw, code: null, name: name || raw, lat: null, lng: null };
  };
};
