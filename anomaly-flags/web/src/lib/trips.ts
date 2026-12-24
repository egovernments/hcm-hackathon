// Finds the trips outside the assigned area in a worker's GPS positions, so a map can show those instead of a line for the whole day.
import type { GeoPoint } from "../api/types";
import { clock } from "./format";

export interface Area {
  lat: number;
  lon: number;
  radius_m: number;
}
/** `path` starts at the last position inside the area and ends at the first one back inside, where those exist. */
export interface Trip {
  path: GeoPoint[];
  far: GeoPoint;
  from: number | undefined;
  to: number | undefined;
}

const RAD = Math.PI / 180;
export function metres(a: GeoPoint, b: GeoPoint): number {
  const s =
    Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, s)));
}
/** Direction from a to b in degrees, clockwise from north. */
export function bearing(a: GeoPoint, b: GeoPoint): number {
  const east = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * RAD);
  return (Math.atan2(east, b.lat - a.lat) / RAD + 360) % 360;
}

export function tripsOutside(route: GeoPoint[], area: Area): Trip[] {
  const away = route.map((p) => metres(p, area));
  const out: Trip[] = [];
  for (let i = 0; i < route.length; i++) {
    if (!(away[i]! > area.radius_m)) continue;
    let end = i;
    while (end + 1 < route.length && away[end + 1]! > area.radius_m) end++;
    let far = i;
    for (let k = i; k <= end; k++) if (away[k]! > away[far]!) far = k;
    out.push({
      path: route.slice(Math.max(0, i - 1), end + 2),
      far: route[far]!,
      from: route[i]!.ts,
      to: route[end]!.ts,
    });
    i = end;
  }
  return out;
}

const SAME_PLACE_M = 500;
/** One label for each place, so trips to the same place do not cover each other's times. */
export function tripLabels(trips: Trip[]): { at: GeoPoint; text: string }[] {
  const places: { at: GeoPoint; times: string[] }[] = [];
  for (const t of trips) {
    const [from, to] = [clock(t.from), clock(t.to)];
    const time = from === to ? from : `${from} to ${to}`;
    const known = places.find((p) => metres(p.at, t.far) < SAME_PLACE_M);
    if (known) known.times.push(time);
    else places.push({ at: t.far, times: [time] });
  }
  return places.map((p) => ({ at: p.at, text: `Outside ${p.times.join(" and ")}` }));
}
