// Where a health area is, and whether a position is inside it. No UI here.

import { createContext } from "react";
import type { Answers, AskedVillage, Values } from "../api/collectTypes";
import type { Outline } from "../api/types";
import { NAME } from "./answers";

export interface HealthArea {
  name: string;
  /** Null: HCM has no outline of it. */
  outline: GeoJSON.Geometry | null;
}

/** The health area a form is about; null: only a try of the form. */
export const FormArea = createContext<HealthArea | null>(null);

function polygonsOf(outline: GeoJSON.Geometry | null): GeoJSON.Position[][][] {
  if (outline?.type === "Polygon") return [outline.coordinates];
  return outline?.type === "MultiPolygon" ? outline.coordinates : [];
}

/** To draw it on the map of a plan; null: there is nothing to draw. */
export function outlineToDraw(area: HealthArea | null): Outline | null {
  const coordinates = polygonsOf(area?.outline ?? null);
  if (!area || !coordinates.length) return null;
  const shape = { type: "MultiPolygon" as const, coordinates };
  return { boundary_code: area.name, name: area.name, in_plan: true, is_village: false, shape };
}

/** Is it outside HCM's outline? False as well when nobody can tell: half a position, or no outline. */
export function isOutside(values: Values, area: HealthArea | null): boolean {
  const { lat, lon } = values;
  const polygons = polygonsOf(area?.outline ?? null);
  if (typeof lat !== "number" || typeof lon !== "number" || !polygons.length) return false;
  return !polygons.some((rings) => rings.filter((ring) => surrounds(ring, lat, lon)).length % 2 === 1); // 2: in a hole
}

/** Counts how often a line from the point to the east crosses the ring: an odd number of times from inside. */
function surrounds(ring: GeoJSON.Position[], lat: number, lon: number): boolean {
  let inside = false;
  ring.forEach(([x1 = 0, y1 = 0], index) => {
    const [x2 = 0, y2 = 0] = ring[(index + 1) % ring.length]!;
    if (y1 > lat !== y2 > lat && lon < x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1)) inside = !inside;
  });
  return inside;
}

/** The names of the villages of an answer whose position is outside. */
export function namesOutside(answers: Answers, villages: AskedVillage[], area: HealthArea | null): string[] {
  const known = villages.filter(
    (v) => !answers.empty.includes(v.code) && isOutside(answers.villages[v.code] ?? {}, area),
  );
  const added = answers.new_villages.filter((values) => isOutside(values, area));
  return [...known.map((v) => v.name), ...added.map((values) => String(values[NAME] ?? ""))];
}
