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

/** The figures checked once before the first build: what work and money every number of the plan is made of. */
const KEY_SINGLE = ["net_cost", "agent_day_cost", "supervisor_day_cost", "people_per_household", "distribution_days"];

export interface KeyFigureGroup {
  title: string;
  rates: Rate[];
}

/** The key figures of the plan (its own values, not a health area's), grouped; groups the plan lacks are left out. */
export function keyFigures(rates: Rate[]): KeyFigureGroup[] {
  const plan = rates.filter((r) => !r.location_id);
  const single = KEY_SINGLE.flatMap((key) => plan.filter((r) => r.key === key));
  const ofTable = (table: string, column: string) =>
    plan.filter((r) => tableOf(r.key) === table && r.key.endsWith(`.${column}`));
  return [
    { title: "Unit costs and days", rates: single },
    { title: "Households a team covers in a day", rates: ofTable("area_norm", "households_per_team_day") },
    { title: "Vehicle cost per km", rates: ofTable("vehicle", "cost_per_km") },
  ].filter((g) => g.rates.length > 0);
}

/** What to save: the figures typed differently from the plan's value. */
export function changedFigures(rates: Rate[], typed: Record<string, string>): { key: string; value: number }[] {
  return rates.flatMap((r) => {
    if (r.location_id) return []; // the plan's own value; a health area's is changed in "Try it out"
    const text = typed[r.key];
    if (text === undefined || text.trim() === "") return [];
    const value = Number(text);
    return Number.isFinite(value) && value > 0 && value !== r.value ? [{ key: r.key, value }] : [];
  });
}
