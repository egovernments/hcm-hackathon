// What the screen needs to know about an issue, without any UI: plain names, which fixes can be edited, and the
// issue's evidence and suggested fix read safely. The API types both as free JSON, so nothing is trusted to have a
// shape until it is checked here.

import type { EditFix, Issue } from "../api/types";
import { parseCount, parseNumber, parsePosition, type Position } from "./parse";

export type Decision = "accepted" | "edited" | "rejected";

export const DECISION_WORD: Record<Decision, string> = {
  accepted: "Accepted",
  edited: "Changed and accepted",
  rejected: "Rejected",
};

const RULE_LABEL: Record<string, string> = {
  transport_suggestion: "Transport",
  boundary_unmatched: "Place not matched",
  file_rate_differs: "File uses another rate",
  calculation_failed: "Could not calculate",
  user_numbers_lost: "Your change was lost",
  duplicate_settlement: "Village twice",
  site_values_differ: "Site values differ",
  point_unusable: "Position unusable",
  population_not_positive: "No population",
  no_rows_kept: "No rows kept",
  unreadable_number: "Unreadable number",
  value_no_code: "Unknown value",
  repeated_settlements: "Repeated villages",
  same_boundary: "Same HCM boundary",
  formula_without_value: "Formula without value",
  subtotal_differs: "File total differs",
  source_gap_golden: "Last campaign differs",
  missing_from_file: "Village missing",
  area_missing_from_file: "Health area missing",
  area_gap_worldpop: "WorldPop differs",
  missed_settlement: "Buildings: missed settlement",
  village_not_in_plan: "Buildings: HCM village not in the plan",
  too_few_villages_on_map: "Too few villages on the map",
  closer_site: "Buildings: closer site",
  move_site: "Buildings: move a site",
  add_booth: "Buildings: extra camp",
  low_site_coverage: "Buildings: many too far",
  site_without_position: "Site place unknown",
  buildings_not_read: "Buildings not read",
  boundary_overlap: "Outlines overlap",
  shape_outside_plan: "Outline outside the plan",
  last_site_place: "Same place as last time",
  coordinates_swapped: "Latitude and longitude swapped",
  coordinates_far_away: "Coordinates far away",
  default_value_used: "Value assumed",
  village_without_population: "No population in the file",
};

/** A plain name for the rule; a rule this app does not know yet falls back to its code in words. */
export function ruleLabel(rule: string): string {
  return RULE_LABEL[rule] ?? rule.replace(/_/g, " ");
}

/** These close when the work is done; the server refuses a decision (SOLVED_BY_DOING in the backend). */
const CLOSES_BY_ITSELF: Record<string, string> = {
  boundary_unmatched: "Closes when each of its places is decided.",
  calculation_failed: "Closes when the missing value or rate is set.",
  totals_mismatch: "Closes when the mapping is fixed and the plan is built again.",
  default_value_used: "Closes when each site it names has its own vehicle: click the vehicle on the site to set it.",
};

export function closesByItself(rule: string): string | null {
  return CLOSES_BY_ITSELF[rule] ?? null;
}

const TYPE_WORD: Record<string, string> = {
  suggestion: "Suggestion",
  problem: "Problem",
  source_gap: "Outside data",
  info: "Note",
};

export function issueKind(issue: Issue): string {
  const word = TYPE_WORD[issue.type] ?? "Note";
  return issue.severity === "blocking" ? `${word}: must be decided` : word;
}

export function severityTone(issue: Issue): "red" | "amber" | "blue" {
  return issue.severity === "blocking" ? "red" : issue.severity === "warning" ? "amber" : "blue";
}

// ---------------------------------------------------------------- reading JSON safely

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** The suggested fix, with only the fields this app uses, each checked. */
export interface Fix {
  command: string;
  locationId?: string;
  field?: string;
  key?: string;
  value?: number | string | null;
  name?: string;
  servedById?: string;
  healthAreaId?: string;
  population?: number | null; // null: nobody has counted the people yet
  position?: Position;
  /** A fix of many places at once (`set_positions`): how many. */
  places?: number;
}

export function readFix(issue: Issue): Fix | null {
  const f = issue.suggested_fix;
  if (!isObject(f)) return null;
  const command = str(f.command);
  if (!command) return null;
  const latitude = num(f.latitude);
  const longitude = num(f.longitude);
  const value = f.value;
  return {
    command,
    locationId: str(f.location_id),
    field: str(f.field),
    key: str(f.key),
    value: typeof value === "number" || typeof value === "string" || value === null ? value : undefined,
    name: str(f.name),
    servedById: str(f.served_by_id),
    healthAreaId: str(f.health_area_id),
    population: f.population === null ? null : num(f.population),
    position: latitude !== undefined && longitude !== undefined ? { latitude, longitude } : undefined,
    places: Array.isArray(f.positions) ? f.positions.length : undefined,
  };
}

const EDITABLE = new Set([
  "set_override",
  "set_assumption",
  "add_settlement",
  "add_site",
  "set_position",
  "move_settlement",
]);

/** The backend lets the user change the values of these fixes before they run ("edited"). */
export function canEdit(fix: Fix | null): boolean {
  return fix !== null && EDITABLE.has(fix.command);
}

/** A new village the buildings found: only a person can say how many people live there. */
export function needsPeople(fix: Fix | null): boolean {
  return fix?.command === "add_settlement" && (fix.population === null || fix.population === undefined);
}

export type FixKind = "vehicle" | "village" | "site" | "position" | "move" | "number";

export function fixKind(fix: Fix): FixKind {
  if (fix.command === "set_override" && fix.field === "transport_mode") return "vehicle";
  if (fix.command === "add_settlement") return "village";
  if (fix.command === "add_site") return "site";
  if (fix.command === "set_position") return "position";
  if (fix.command === "move_settlement") return "move";
  return "number";
}

/** What the user typed into the edit form, as text. */
export interface FixForm {
  value: string;
  name: string;
  people: string;
  site: string;
  lat: string;
  lon: string;
}

export function fixForm(fix: Fix): FixForm {
  return {
    value: fix.value === null || fix.value === undefined ? "" : String(fix.value),
    name: fix.name ?? "",
    people: fix.population === null || fix.population === undefined ? "" : String(fix.population),
    site: fix.servedById ?? "",
    lat: fix.position ? String(fix.position.latitude) : "",
    lon: fix.position ? String(fix.position.longitude) : "",
  };
}

/**
 * The `edit` to send with the decision "edited": only the values this kind of fix takes, and a position only
 * when the user moved it. `null` while the form is not complete or not valid.
 */
export function buildEdit(fix: Fix, form: FixForm): EditFix | null {
  const where = parsePosition(form.lat, form.lon);
  if (where === "invalid") return null;
  const moved =
    where && (where.latitude !== fix.position?.latitude || where.longitude !== fix.position?.longitude) ? where : {};
  switch (fixKind(fix)) {
    case "village": {
      const people = parseCount(form.people);
      if (!form.name.trim() || people === null || !form.site) return null;
      return { name: form.name.trim(), population: people, served_by_id: form.site, ...moved };
    }
    case "site":
      return form.name.trim() ? { name: form.name.trim(), ...moved } : null;
    case "position":
      return where;
    case "move":
      return form.site ? { served_by_id: form.site } : null;
    case "vehicle":
      return form.value ? { value: form.value } : null;
    case "number": {
      const n = parseNumber(form.value);
      return n === null ? null : { value: n };
    }
  }
}

/** The facts behind an issue that the card shows as a small comparison. */
/** What to do about an issue without a fix, where the card alone does not say it. */
const WHAT_TO_DO: Record<string, string> = {
  coordinates_far_away: "Mark it as handled, or put the village on the map (Place, in its site's list).",
  village_without_population: "Correct the file and upload it as a replacement (Your files, Replace this file).",
};

export function whatToDo(rule: string): string | null {
  return WHAT_TO_DO[rule] ?? null;
}

// ---------------------------------------------------------------- one answer for a whole kind

/** Each of these changes the totals of the plan: ask before deciding all of them at once. */
const CHANGES_TOTALS = new Set(["missing_from_file", "source_gap_golden", "add_booth"]);

export interface IssueGroup {
  rule: string;
  issues: Issue[];
}

/** The open issues by kind, the kinds with something to decide first, then the largest. */
export function groupByRule(issues: Issue[]): IssueGroup[] {
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) groups.set(issue.rule, [...(groups.get(issue.rule) ?? []), issue]);
  const blocking = (g: Issue[]) => g.some((i) => i.severity === "blocking");
  return [...groups.entries()]
    .map(([rule, list]) => ({ rule, issues: list }))
    .sort(
      (a, b) =>
        Number(blocking(b.issues)) - Number(blocking(a.issues)) ||
        b.issues.length - a.issues.length ||
        a.rule.localeCompare(b.rule),
    );
}

/**
 * "Accept all" runs every fix of the kind: only when each issue has one that needs nothing more from the user
 * (a missed settlement needs its people first), and not for kinds that close by themselves.
 */
export function canAcceptAll(group: IssueGroup): boolean {
  if (closesByItself(group.rule) || group.rule === "missed_settlement") return false;
  return group.issues.every((i) => {
    const fix = readFix(i);
    return fix !== null && !needsPeople(fix);
  });
}

/** "Reject all": any kind a user may decide. */
export function canRejectAll(group: IssueGroup): boolean {
  return closesByItself(group.rule) === null;
}

export function changesTotals(rule: string): boolean {
  return CHANGES_TOTALS.has(rule);
}

export interface Evidence {
  transport?: { from: { vehicle: string; trips: number }; to: { vehicle: string; trips: number } };
  outside?: { ours: number | null; source: string; year: number | undefined; value: number; gapPercent: number | null };
  /** Only the village of the earlier place is known, not the exact spot. */
  approximate?: boolean;
  /** The row of the file that has the village without a population. */
  rowInFile?: number;
}

function trip(v: unknown): { vehicle: string; trips: number } | undefined {
  if (!isObject(v)) return undefined;
  const vehicle = str(v.vehicle);
  const trips = num(v.trips);
  return vehicle !== undefined && trips !== undefined ? { vehicle, trips } : undefined;
}

export function readEvidence(issue: Issue): Evidence {
  const e = issue.evidence;
  const out: Evidence = {};
  const from = trip(e.current);
  const to = trip(e.proposed);
  if (from && to) out.transport = { from, to };
  if (isObject(e.baseline)) {
    const value = num(e.baseline.value);
    if (value !== undefined) {
      out.outside = {
        ours: num(e.ours) ?? null,
        source: str(e.baseline.source) ?? "",
        year: num(e.baseline.year),
        value,
        gapPercent: num(e.gap_percent) ?? null,
      };
    }
  }
  if (e.approximate === true) out.approximate = true;
  const row = num(e.row_in_file);
  if (row !== undefined) out.rowInFile = row;
  return out;
}
