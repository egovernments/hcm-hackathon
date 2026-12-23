// The standard figures (master data) and the plan's rates made from them, grouped the way a planner thinks about
// them. No UI here.

import type { Rate } from "../api/types";

/** "≈ 2.9 workers per 100 households a day", from households a team covers and workers per team. */
export function workersPer100(householdsPerTeamDay: number, agentsPerTeam: number | null): number | null {
  if (!agentsPerTeam || householdsPerTeamDay <= 0) return null;
  return Math.round((1000 * agentsPerTeam) / householdsPerTeamDay) / 10;
}

/** The groups of the "Try it out" page, in this order. Facts are not tried out, so they are not here. */
export type FigureGroup = "area_norm" | "vehicle" | "road" | "cost" | "other";

export const GROUP_WORDS: Record<FigureGroup, { title: string; hint: string }> = {
  area_norm: { title: "Workforce by area type", hint: "How many households a team covers in a day, by area type." },
  vehicle: { title: "Vehicles", hint: "What a vehicle carries and what it costs." },
  road: { title: "Roads", hint: "How much longer and dearer a trip is on each kind of road." },
  cost: { title: "Unit costs", hint: "What one day of work and one net cost." },
  other: { title: "Other figures", hint: "People per household, nets per bale, days, teams." },
};

const ORDER: FigureGroup[] = ["area_norm", "vehicle", "road", "cost", "other"];

/** The table of a master data figure (`vehicle.truck_6t.cost_per_km` → `vehicle`); empty for a single figure. */
export function tableOf(key: string): string | null {
  const parts = key.split(".");
  return parts.length === 3 ? (parts[0] ?? null) : null;
}

export function groupOf(rate: Pick<Rate, "key" | "category">): FigureGroup | null {
  if (rate.category === "facts") return null;
  const table = tableOf(rate.key);
  if (table === "area_norm" || table === "vehicle" || table === "road") return table;
  if (rate.category === "cost") return "cost";
  return "other";
}

/** The plan's rates for the whole plan, by group in the page's order. Health areas' own rates are left out. */
export function groupRates(rates: Rate[]): { group: FigureGroup; rates: Rate[] }[] {
  const plan = rates.filter((r) => !r.location_id);
  return ORDER.map((group) => ({ group, rates: plan.filter((r) => groupOf(r) === group) })).filter(
    (g) => g.rates.length > 0,
  );
}
