/**
 * Distance arithmetic, shared by the live client and the fixture.
 *
 * Both need it for the same reason: HCM's household search returns results
 * ordered by distance but never the distance itself, and the readback says
 * "four metres away" out loud.
 */

/**
 * Metres between two points, by the spherical law of cosines.
 *
 * The same formula HCM's own `HouseholdRepository` uses, including the clamp
 * before `acos` — floating point can push the cosine a hair past 1 for two
 * points at the same spot, and `Math.acos(1.0000000000000002)` is `NaN`.
 *
 * `6371400` is the Earth's radius in metres; HCM's version uses `6371.4` and
 * works in kilometres, which is the same constant and the reason its search
 * radius is in kilometres too.
 */
export function distanceMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const cos =
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.cos(rad(bLng) - rad(aLng)) +
    Math.sin(rad(aLat)) * Math.sin(rad(bLat));
  return 6371400 * Math.acos(Math.min(Math.max(cos, -1), 1));
}
