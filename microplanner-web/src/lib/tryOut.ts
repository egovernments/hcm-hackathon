// "Try it out" (L9): figures the user tries for the plan or one health area, kept as named scenarios in the
// browser only, and what the server says they would give. Nothing here is stored anywhere. No UI here.

import type { AreaTried, Rate, RateChange, SiteTried, TotalChange, Tried } from "../api/types";
import { COST_FIELDS, MONEY } from "./money";
import { parseNumber } from "./parse";

/** A figure as the user typed it. `areaId` empty: the whole plan. `toDefault`: back to the usual figure
 * (for a health area: the plan's figure again), whatever `text` says. */
export interface Edit {
  key: string;
  areaId: string | null;
  text: string;
  toDefault?: boolean;
}

export interface Scenario {
  name: string;
  edits: Edit[];
}

/** Up to three sets of figures are kept side by side. */
export const MAX_SCENARIOS = 3;

export function sameEdit(a: { key: string; areaId: string | null }, b: { key: string; areaId: string | null }) {
  return a.key === b.key && a.areaId === b.areaId;
}

/** The value the plan uses now: the health area's own rate, else the plan's. */
export function currentValue(rates: Rate[], key: string, areaId: string | null): number | null {
  const own = areaId ? rates.find((r) => r.key === key && r.location_id === areaId) : undefined;
  return (own ?? rates.find((r) => r.key === key && !r.location_id))?.value ?? null;
}

/** Sets one edit; the others stay in their order. An empty text stays, so that the user can type again. */
export function setEdit(edits: Edit[], edit: Edit): Edit[] {
  const at = edits.findIndex((e) => sameEdit(e, edit));
  return at < 0 ? [...edits, edit] : edits.map((e, i) => (i === at ? edit : e));
}

export function dropEdit(edits: Edit[], edit: Pick<Edit, "key" | "areaId">): Edit[] {
  return edits.filter((e) => !sameEdit(e, edit));
}

/** Whether going back changes anything: the plan's figure is not the usual one, or the area has its own. */
export function canGoBack(rates: Rate[], key: string, areaId: string | null): boolean {
  if (areaId) return rates.some((r) => r.key === key && r.location_id === areaId);
  const rate = rates.find((r) => r.key === key && !r.location_id);
  return rate !== undefined && rate.value !== rate.default_value;
}

/** What is sent to the server: only numbers that differ from what the plan uses now. */
export function changesOf(edits: Edit[], rates: Rate[]): RateChange[] {
  return edits.flatMap((e): RateChange[] => {
    if (e.toDefault)
      return canGoBack(rates, e.key, e.areaId) ? [{ key: e.key, location_id: e.areaId, value: null }] : [];
    const value = parseNumber(e.text);
    if (value === null || value === currentValue(rates, e.key, e.areaId)) return [];
    return [{ key: e.key, location_id: e.areaId, value }];
  });
}

/** Adds a scenario, or replaces one of the same name; refused (`null`) beyond the limit. */
export function keepScenario(list: Scenario[], scenario: Scenario): Scenario[] | null {
  const name = scenario.name.trim();
  const edits = scenario.edits.filter((e) => e.toDefault || e.text.trim() !== "");
  if (!name || !edits.length) return null;
  const at = list.findIndex((s) => s.name === name);
  if (at >= 0) return list.map((s, i) => (i === at ? { name, edits } : s));
  if (list.length >= MAX_SCENARIOS) return null;
  return [...list, { name, edits }];
}

export interface CompareRow {
  field: string;
  label: string;
  unit: string | null;
  now: number;
  /** One per scenario, in its order; empty: that answer did not have this total. */
  tried: (number | null)[];
}

/** The totals now next to each scenario's, for every total that moves in at least one of them. */
export function compareRows(results: Tried[]): CompareRow[] {
  const first = results[0];
  if (!first) return [];
  return first.totals
    .map((t) => ({
      field: t.field,
      label: t.label,
      unit: t.unit,
      now: t.before,
      tried: results.map((r) => r.totals.find((x) => x.field === t.field)?.after ?? null),
    }))
    .filter((row) => row.tried.some((v) => v !== null && v !== row.now));
}

function costChange(totals: TotalChange[]): number {
  const total = totals.find((t) => t.field === "total_cost");
  if (total) return Math.abs(total.after - total.before);
  return totals.reduce((sum, t) => sum + Math.abs(t.after - t.before), 0);
}

/** The health areas whose total cost moves most (else whose totals move most), first; those that do not move are left out. */
export function areasThatChangeMost(areas: AreaTried[], most = 5): AreaTried[] {
  return areas
    .filter((a) => a.totals.some((t) => t.before !== t.after))
    .sort((a, b) => costChange(b.totals) - costChange(a.totals))
    .slice(0, most);
}

function siteWeight(site: SiteTried): number {
  const cost =
    site.changes.find((c) => c.field === "total_cost") ?? site.changes.find((c) => COST_FIELDS.includes(c.field));
  if (cost && typeof cost.before === "number" && typeof cost.after === "number")
    return Math.abs(cost.after - cost.before);
  return site.changes.length;
}

export function sitesThatChangeMost(sites: SiteTried[], most = 5): SiteTried[] {
  return sites
    .filter((s) => s.changes.length > 0)
    .sort((a, b) => siteWeight(b) - siteWeight(a))
    .slice(0, most);
}

/** The scenario with the lowest total cost, if the totals have a cost and one is lower than now. */
export function cheapestScenario(results: Tried[]): number | null {
  let best: number | null = null;
  let lowest = Infinity;
  results.forEach((r, i) => {
    const total = r.totals.find((t) => t.field === "total_cost");
    if (total && total.after < total.before && total.after < lowest) [best, lowest] = [i, total.after];
  });
  return best;
}

/** "Good", "bad" or nothing: a cost that goes down is good; counts are neither. */
export function changeTone(unit: string | null, diff: number): "good" | "bad" | null {
  if (unit !== MONEY || diff === 0) return null;
  return diff < 0 ? "good" : "bad";
}
