// Choosing a site's place from HCM's facilities of earlier campaigns. No UI here.

import type { EarlierPlace, Location } from "../api/types";

export type PlaceTarget = { latitude: number; longitude: number } | { located_in_id: string };

/**
 * Where the site goes: the facility's own position; without one, the village of the plan with the facility's
 * HCM code. Null: neither is known, so it can't be used.
 */
export function earlierPlaceTarget(place: EarlierPlace, villages: Location[]): PlaceTarget | null {
  if (place.latitude !== null && place.longitude !== null) {
    return { latitude: place.latitude, longitude: place.longitude };
  }
  const village = villages.find((v) => v.boundary_code === place.boundary_code);
  return village ? { located_in_id: village.id } : null;
}

/** The site's own health area first, then by name. */
export function sortForSite(places: EarlierPlace[], site: Location, areaCode: string | null): EarlierPlace[] {
  const own = (p: EarlierPlace) =>
    (areaCode !== null && p.boundary_code.startsWith(areaCode)) ||
    (p.health_area !== null && p.health_area === site.parent_name);
  return [...places].sort((a, b) => Number(own(b)) - Number(own(a)) || a.name.localeCompare(b.name));
}
