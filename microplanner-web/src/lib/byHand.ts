// The sites and villages a question wants something entered for. No UI here.

import type { Issue, Location } from "../api/types";
import { formatNumber, plural } from "../labels";

export interface PlaceToEnter {
  /** The id of the place; its name when it is not in the plan yet. */
  key: string;
  name: string;
  hint?: string;
  /** Empty: not in the plan yet. */
  place?: Location;
  /** For a village to add: its health area and its code in HCM, when they are known. */
  areaId?: string;
  code?: string;
}

type Json = Record<string, unknown>;

const listOf = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter((v): v is Json => typeof v === "object" && v !== null) : [];
const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const number = (value: unknown) => (typeof value === "number" ? value : undefined);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function placesToEnter(issue: Issue, places: Location[]): PlaceToEnter[] {
  const byId = new Map(places.map((p) => [p.id, p]));
  const row = (place: Location, hint?: string): PlaceToEnter => ({ key: place.id, name: place.name, place, hint });
  const named = (issue.evidence.location_ids as unknown[] | undefined) ?? [];
  const ofPlan = (Array.isArray(named) ? named : []).flatMap((id) => {
    const place = byId.get(text(id) ?? "");
    return place ? [place] : [];
  });
  const villages = listOf(issue.evidence.villages);

  switch (issue.rule) {
    case "default_value_used":
    case "depot_distance_zero":
    case "distance_to_old_site":
      return ofPlan.map((p) => row(p));
    case "site_without_position":
      return ofPlan.filter((p) => p.latitude === null).map((p) => row(p));
    case "coordinates_far_away":
      return villages.flatMap((v) => {
        const place = byId.get(text(v.location_id) ?? "");
        const km = number(v.km_away);
        const hint =
          km === undefined ? undefined : `The file puts it ${formatNumber(km)} km away from where HCM knows it.`;
        return place ? [row(place, hint)] : [];
      });
    case "too_few_villages_on_map":
      return places
        .filter((p) => p.level === "settlement" && p.latitude === null)
        .map((p) => row(p, p.parent_name ?? ""));
    case "village_not_in_plan":
    case "village_without_population":
      return villages.flatMap((v) => {
        const name = text(v.name);
        const areaId = issue.rule === "village_not_in_plan" ? (issue.location_id ?? undefined) : undefined;
        const known = places.some(
          (p) => p.level === "settlement" && same(p.name, name ?? "") && (!areaId || p.parent_id === areaId),
        );
        if (name === undefined || known) return [];
        const [fileRow, buildings] = [number(v.row), number(v.buildings)];
        const hint = fileRow ? `Row ${fileRow} of your file` : buildings ? plural(buildings, "house") : undefined;
        return [{ key: name, name, hint, areaId, code: text(v.boundary_code) }];
      });
  }
  return [];
}
