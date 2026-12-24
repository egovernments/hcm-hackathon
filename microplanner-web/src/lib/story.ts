// What people changed, in one line each: "Dembe is served by Site Beta 1 (before: Site Alpha 1)". No UI here.

import type { Action, NumberChange, StoryEntry, TotalChange } from "../api/types";
import { fieldLabel, formatNumber, rateLabel } from "../labels";
import { changeWords, COST_FIELDS, formatMoney } from "./money";

export function actionWords(a: Action): string {
  const place = a.place ?? "A place";
  const [before, after] = [formatNumber(a.before), formatNumber(a.after)];
  switch (a.command) {
    case "set_override":
    case "choose_value":
      // The same value again: the user confirmed what the plan assumed.
      if (before === after) return `${place}: ${fieldLabel(a.field ?? "").toLowerCase()} ${after} (confirmed)`;
      return `${place}: ${fieldLabel(a.field ?? "").toLowerCase()} ${before} → ${after}`;
    case "set_assumption":
      return `${rateLabel(a.field ?? "")}${a.place ? ` in ${a.place}` : ""}: ${before} → ${after}`;
    case "add_settlement":
      return `Village ${place} added with ${after} people`;
    case "add_site":
      return `${place} opened`;
    case "move_settlement":
      return `${place} is served by ${after} (before: ${before})`;
    case "set_position":
      return `${place} put on the map`;
    case "remove_place":
      return `${place} removed`;
    default:
      return `${place} changed`;
  }
}

/** What a planner cares about most comes first. */
const ORDER = ["total_cost", "trips", "bales", "teams", "nets", "population", "days", "agents", "households"];

export function topNumbers(numbers: NumberChange[], most = 3): NumberChange[] {
  const rank = (n: NumberChange) => (ORDER.indexOf(n.field) + ORDER.length + 1) % (ORDER.length + 1);
  return [...numbers].sort((x, y) => rank(x) - rank(y)).slice(0, most);
}

/** `currency`: amounts of the cost fields are money. */
export function numberWords(n: NumberChange, currency: string | null = null): string {
  const show = (v: unknown) =>
    COST_FIELDS.includes(n.field) && typeof v === "number" ? formatMoney(v, currency) : formatNumber(v);
  return `${n.place}: ${fieldLabel(n.field).toLowerCase()} ${show(n.before)} → ${show(n.after)}`;
}

/** What was done, or that nothing was. */
export function headline(entry: StoryEntry): string {
  if (!entry.actions.length) return entry.decision === "rejected" ? "Nothing changed" : "Checked, nothing changed";
  const [first, ...others] = entry.actions.map(actionWords);
  return others.length ? `${first}, and ${others.length} more` : (first ?? "");
}

/** "Transport trips: 15 → 8", for each total that moves; the cost first, in money. */
export function totalWords(totals: TotalChange[], currency: string | null = null): string[] {
  return changeWords(totals, currency);
}

/** Why each place looks as it does, for the map: every answer and change that touched it. */
export function notesByPlace(story: StoryEntry[]): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  for (const entry of story)
    for (const action of entry.actions) {
      if (!action.location_id) continue;
      const numbers = topNumbers(
        entry.numbers.filter((n) => n.location_id === action.location_id),
        2,
      ).map((n) => `${fieldLabel(n.field)} ${formatNumber(n.before)} → ${formatNumber(n.after)}`);
      const line = [actionWords(action), ...numbers].join(". ") + (entry.reason ? `. Why: ${entry.reason}` : "");
      notes.set(action.location_id, [...(notes.get(action.location_id) ?? []), line]);
    }
  return notes;
}
