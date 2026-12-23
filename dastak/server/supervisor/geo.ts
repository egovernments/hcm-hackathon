/** Distances on the ground, in metres. Good to well under a metre at street scale. */

const EARTH_RADIUS_M = 6_371_000;
const RAD = Math.PI / 180;

export interface Point {
  lat: number;
  lng: number;
}

/** Great-circle distance between two points. */
export function distanceM(a: Point, b: Point): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Local flat metres around an origin. Fine across one ward. */
function toXY(origin: Point, p: Point): [number, number] {
  return [
    (p.lng - origin.lng) * RAD * EARTH_RADIUS_M * Math.cos(origin.lat * RAD),
    (p.lat - origin.lat) * RAD * EARTH_RADIUS_M,
  ];
}

function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Distance from a point to a building outline (a closed ring of [lng, lat],
 * GeoJSON order). Zero when the point is inside it.
 */
export function distanceToRingM(point: Point, ring: number[][]): number {
  if (ring.length === 0) return Infinity;
  const xy = ring.map(([lng, lat]) => toXY(point, { lat: lat!, lng: lng! }));
  let inside = false;
  let nearest = Infinity;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
    const [xi, yi] = xy[i]!;
    const [xj, yj] = xy[j]!;
    if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi) inside = !inside;
    nearest = Math.min(nearest, segmentDistance(0, 0, xi, yi, xj, yj));
  }
  return inside ? 0 : nearest;
}

/** The average of a ring's corners: a label point, not a true centroid. */
export function ringCentre(ring: number[][]): Point {
  const corners = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1]
    ? ring.slice(0, -1)
    : ring;
  const sum = corners.reduce((acc, [lng, lat]) => [acc[0]! + lng!, acc[1]! + lat!], [0, 0]);
  return { lat: sum[1]! / corners.length, lng: sum[0]! / corners.length };
}
