// Turns a flag's `evidence` object into rows a person can read. Nothing is invented: only what the engine sent is shown.
import type { Evidence } from "../api/types";
import { humanize, num } from "./format";

const HIDDEN = new Set(["points", "deliveries", "centre", "cross_team_match"]);

const LABELS: Record<string, string> = {
  count: "Deliveries involved",
  max_distance_m: "Furthest from the area centre",
  assigned_radius_m: "Assigned radius",
  allowed_radius_m: "Allowed radius",
  peak_per_minute: "Most in one minute",
  limit: "Limit",
  minute: "At",
  window: "Allowed hours",
  times: "Recorded at",
  unaccounted_pct: "Unaccounted share",
  tolerance_pct: "Tolerance",
  last_sync: "Last sync",
  limit_minutes: "Limit (minutes)",
  gap_minutes: "Gap so far (minutes)",
  visited_pct: "Households visited",
  expected_min_pct: "Expected at least",
  radius_m: "Area radius",
};
const METRES = new Set(["max_distance_m", "assigned_radius_m", "allowed_radius_m", "radius_m"]);
const PERCENT = new Set(["unaccounted_pct", "tolerance_pct", "visited_pct", "expected_min_pct"]);

function show(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (METRES.has(key) && typeof value === "number")
    return value >= 1000 ? `${num(value / 1000, 1)} km` : `${num(value)} m`;
  if (PERCENT.has(key) && typeof value === "number") return `${num(value, 1)}%`;
  if (typeof value === "number") return num(value, 1);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    if (key === "window") return value.join(" to ");
    return value.length > 12 ? `${value.slice(0, 12).join(", ")} and ${value.length - 12} more` : value.join(", ");
  }
  if (typeof value === "object") return "";
  return String(value);
}

export function evidenceRows(evidence: Evidence): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  for (const [key, value] of Object.entries(evidence)) {
    if (HIDDEN.has(key)) continue;
    const text = show(key, value);
    if (text === "") continue;
    rows.push({ label: LABELS[key] ?? humanize(key), value: text });
  }
  return rows;
}

export interface DuplicateDelivery {
  worker?: string;
  time?: string;
  household?: string;
}
export function duplicateDeliveries(evidence: Evidence): DuplicateDelivery[] {
  const list = evidence["deliveries"];
  return Array.isArray(list) ? (list as DuplicateDelivery[]) : [];
}
