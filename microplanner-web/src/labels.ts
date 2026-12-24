// Plain-language words for the codes the API sends. One place, so every screen says the same thing.

import type { Microplan } from "./api/types";

const FIELD_LABELS: Record<string, string> = {
  health_area: "Health area",
  site: "Distribution site",
  settlement: "Village",
  population: "Population",
  households: "Households",
  nets: "Nets",
  bales: "Bales",
  teams: "Teams",
  agents: "Distributors",
  days: "Days",
  trips: "Trips",
  transport_mode: "Vehicle",
  residence_type: "Area type",
  access: "Access",
  depot_distance_km: "Distance from the depot",
  team_days: "Team days",
  transport_cost: "Transport cost",
  staff_cost: "Staff cost",
  commodity_cost: "Cost of the nets",
  total_cost: "Total cost",
  distance_to_site_km: "Distance to site",
  facility_type: "Facility type",
  road_condition: "Road condition",
  terrain: "Terrain",
  lat: "Latitude",
  lon: "Longitude",
  extra_info: "Keep as extra information",
  not_needed: "Not needed",
  unmapped: "Not understood yet",
  personal_data: "Personal data: removed",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? humanize(field);
}

const RATE_LABELS: Record<string, string> = {
  people_per_household: "People per household",
  people_per_net: "People per net",
  nets_per_bale: "Nets per bale",
  hh_per_team_day: "Households per team per day",
  distribution_days: "Distribution days",
  agents_per_team: "Distributors per team",
  site_reach_km: "How far people walk to a site (km)",
  people_per_building: "People per building",
  teams_per_supervisor: "Teams per supervisor",
  agent_day_cost: "A day of one distributor",
  supervisor_day_cost: "A day of one supervisor",
  net_cost: "One net, delivered",
  min_cost_saved: "Smallest saving worth suggesting another vehicle",
};

/** The columns of the master data's tables, in words. */
const COLUMN_LABELS: Record<string, string> = {
  households_per_team_day: "Households a team covers in a day",
  walk_km: "How far a team walks in a day (km)",
  bales_per_trip: "bales per trip",
  cost_per_km: "cost per km",
  cost_per_day: "cost per day",
  fuel_l_per_km: "fuel per km (litres)",
  distance_factor: "distance factor",
  cost_factor: "cost factor",
  min_buildings_per_km2: "Buildings per km² from",
};

/** A table's row comes first ("Truck (6 t): cost per km"), except by area type ("… in a day — urban"). */
const ROW_LAST = new Set(["area_norm", "area_class"]);

/** A rate of the plan. Master data figures are `table.row.column`: "Truck (6 t): cost per km". */
export function rateLabel(key: string): string {
  const own = RATE_LABELS[key];
  if (own) return own;
  const [table, row, column, ...rest] = key.split(".");
  if (table && row && column && !rest.length) {
    const what = COLUMN_LABELS[column] ?? humanize(column).toLowerCase();
    return ROW_LAST.has(table) ? `${what} — ${codeLabel(row).toLowerCase()}` : `${codeLabel(row)}: ${what}`;
  }
  return humanize(key);
}

const CATEGORY_LABELS: Record<string, string> = {
  workforce: "Workforce",
  logistics: "Vehicles and roads",
  cost: "Unit costs",
  facts: "How a place gets its area type",
  targets: "Targets",
  commodities: "Nets and bales",
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? humanize(category);
}

/** A unit as the user reads it: "money" is the currency of the plan's standard figures. */
export function unitLabel(unit: string | null | undefined, currency: string | null = null): string {
  if (!unit) return "";
  if (unit === "money") return currency ?? "";
  return unit;
}

const CODE_LABELS: Record<string, string> = {
  motorbike: "Motorbike",
  tricycle: "Tricycle",
  pickup: "Pick-up",
  truck_6t: "Truck (6 t)",
  cart: "Cart",
  canoe: "Canoe",
  urban: "Urban",
  rural: "Rural",
  rural_dense: "Rural, dense",
  rural_sparse: "Rural, sparse",
  refugee_camp: "Refugee camp",
  nomadic_camp: "Nomadic camp",
  paved: "Paved road",
  dirt_road: "Dirt road",
  seasonal_only: "Road in the dry season only",
  no_road_footpath: "No road, a footpath",
};

/** The kinds of access to a site, best first. */
export const ACCESS_CODES = ["paved", "dirt_road", "seasonal_only", "no_road_footpath"];
/** The area types of a village. */
export const AREA_TYPES = ["urban", "rural_dense", "rural_sparse", "refugee_camp", "nomadic_camp"];

export function codeLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return CODE_LABELS[code] ?? humanize(code);
}

export const SKIP_REASON: Record<string, string> = {
  above_header: "above the header",
  header: "the header row",
  empty: "empty",
  subtotal: "a total row",
  no_settlement_or_population: "no village or population",
};

export const METHOD_LABEL: Record<string, string> = {
  rule: "Matched by name",
  ai: "AI suggested",
  ai_and_rule: "AI and name rule agree",
  user: "You chose",
};

export const SLOT_LABEL: Record<string, string> = {
  file: "From your data",
  computed: "Calculated",
  user: "Your change",
};

const STATUS_LABEL: Record<string, { text: string; tone: Tone }> = {
  draft: { text: "Draft: add files", tone: "grey" },
  mapping_review: { text: "Checking files", tone: "blue" },
  engine_running: { text: "Calculating", tone: "blue" },
  issue_review: { text: "Decisions", tone: "amber" },
  final: { text: "Ready", tone: "green" },
};

export function statusLabel(plan: Pick<Microplan, "status" | "data_source">): { text: string; tone: Tone } {
  const started = plan.status === "draft" || plan.status === "mapping_review";
  if (started && plan.data_source === "collect") return { text: "Collecting data", tone: "blue" };
  return STATUS_LABEL[plan.status] ?? { text: plan.status, tone: "grey" };
}

export type Tone = "grey" | "blue" | "green" | "amber" | "red";

export function humanize(code: string): string {
  const words = code.replace(/[_.]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatNumber(value: unknown): string {
  if (typeof value === "number") return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (value === null || value === undefined || value === "") return "—";
  return codeLabel(String(value));
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export function when(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
