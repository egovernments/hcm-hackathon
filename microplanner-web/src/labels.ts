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
  residence_type: "Residence type",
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
};

export function rateLabel(key: string): string {
  return RATE_LABELS[key] ?? humanize(key);
}

const CODE_LABELS: Record<string, string> = {
  motorbike: "Motorbike",
  tricycle: "Tricycle",
  pickup: "Pick-up",
  truck_6t: "Truck (6 t)",
  cart: "Cart",
  canoe: "Canoe",
  rural_dense: "Rural, dense",
  rural_sparse: "Rural, sparse",
  refugee_camp: "Refugee camp",
  nomadic_camp: "Nomadic camp",
};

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
