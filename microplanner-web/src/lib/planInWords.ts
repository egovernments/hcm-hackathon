// The plan written out as sentences for supervisors, only from numbers the API returned. No UI here.

import type { Issue, Location, Microplan, PlanSummary, Rate } from "../api/types";
import { codeLabel, fieldLabel, plural } from "../labels";

export interface Words {
  heading: string;
  lines: string[];
}

function num(place: Location, field: string): number | null {
  const v = place.numbers[field]?.final_value;
  return typeof v === "number" ? v : null;
}

function f(value: number | null): string {
  return value === null ? "?" : value.toLocaleString("en-US");
}

/** Empty when nobody gave it, and for a village that has another site now: the file's distance is to the old one. */
function distance(village: Location): number | null {
  const old = village.moved_by !== null && village.numbers.distance_to_site_km?.chosen !== "user";
  return old ? null : num(village, "distance_to_site_km");
}

/** The plan written out as sentences, only from numbers the API returned. */
export function planInWords(
  plan: Microplan,
  summary: PlanSummary,
  places: Location[],
  issues: Issue[],
  rates: Rate[],
): { intro: string; sites: Words[]; watch: string[] } {
  const total = (field: string) => summary.totals.find((t) => t.field === field)?.value ?? null;
  const sites = places.filter((p) => p.level === "site");
  const villages = places.filter((p) => p.level === "settlement");
  const areas = places.filter((p) => p.level === "health_area");
  const days = rates.find((r) => r.key === "distribution_days" && !r.location_id)?.value ?? null;

  const intro =
    `${plan.boundary_name}: ${f(total("population"))} people in ${plural(villages.length, "village")}, served by ${plural(sites.length, "site")} ` +
    `in ${plural(areas.length, "health area")}. You need ${f(total("nets"))} nets (${f(total("bales"))} bales), ` +
    `${plural(total("teams") ?? 0, "team")} with ${plural(total("agents") ?? 0, "distributor")}, and ${plural(total("trips") ?? 0, "trip")} to bring the nets.`;

  const siteWords = sites.map((site): Words => {
    const served = villages.filter((v) => v.served_by_id === site.id);
    const withDistance = served.map((v) => ({ v, km: distance(v) }));
    const farthest = withDistance.filter((x) => x.km !== null).sort((a, b) => (b.km ?? 0) - (a.km ?? 0))[0];
    const vehicle = codeLabel(String(site.numbers.transport_mode?.final_value ?? ""));
    return {
      heading: `${site.name} (${site.parent_name ?? ""})`,
      lines: [
        `Serves ${served.map((v) => v.name).join(", ")}: ${f(num(site, "population"))} people in ${f(num(site, "households"))} households.`,
        `Distances to the site: ${withDistance.map(({ v, km }) => (km === null ? `${v.name} not known` : `${v.name} ${km} km`)).join(", ")}.` +
          (farthest ? ` The farthest is ${farthest.v.name}, ${farthest.km} km away.` : ""),
        `${plural(num(site, "teams") ?? 0, "team")} of distributors (${f(num(site, "agents"))} people) for ${plural(num(site, "days") ?? 0, "day")}.`,
        `${f(num(site, "nets"))} nets = ${plural(num(site, "bales") ?? 0, "bale")}, brought in ${plural(num(site, "trips") ?? 0, "trip")} by ${vehicle.toLowerCase()}.`,
      ],
    };
  });

  const watch: string[] = [];
  for (const site of sites) {
    const d = num(site, "days");
    if (days !== null && d !== null && d >= days - 1)
      watch.push(`${site.name} needs ${d} of the ${days} distribution days: little room if something slips.`);
  }
  for (const v of villages) {
    if (!v.boundary_code)
      watch.push(`${v.name} is not in HCM yet. It is planned, but HCM must add it before the campaign.`);
    if (distance(v) === null) watch.push(`${v.name}: distance to its site is not known.`);
  }
  const userChanges = places.flatMap((p) =>
    Object.entries(p.numbers)
      .filter(([, n]) => n.chosen === "user")
      .map(([field]) => `${p.name} ${fieldLabel(field).toLowerCase()}`),
  );
  if (userChanges.length) watch.push(`Changed by hand: ${userChanges.join(", ")}.`);
  const open = issues.filter((i) => i.status === "open");
  if (open.length) watch.push(`${plural(open.length, "suggestion")} not decided yet.`);
  return { intro, sites: siteWords, watch };
}
