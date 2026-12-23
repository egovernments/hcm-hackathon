// Money in the plan (L9): amounts in the currency of the plan's standard figures, and the lines that say what a
// change does to the totals, with the cost first. No UI here.

import type { TotalChange } from "../api/types";
import { formatNumber } from "../labels";

/** The unit the API gives an amount of money. Its currency is the master data's. */
export const MONEY = "money";

/** The cost measures of a plan, the total first. */
export const COST_FIELDS = ["total_cost", "transport_cost", "staff_cost", "commodity_cost"];

export function isMoney(unit: string | null | undefined): boolean {
  return unit === MONEY;
}

/** "31,200 XAF": whole units, the currency after. Without a currency only the number. */
export function formatMoney(value: number | null | undefined, currency: string | null): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const amount = Math.round(value).toLocaleString("en-US");
  return currency ? `${amount} ${currency}` : amount;
}

/** "−31,200 XAF", "+1,000 XAF", "no change": a difference of money with its sign. */
export function formatMoneyChange(diff: number, currency: string | null): string {
  const rounded = Math.round(diff);
  if (rounded === 0) return "no change";
  return `${rounded > 0 ? "+" : "−"}${formatMoney(Math.abs(rounded), currency)}`;
}

/** A value of any unit: money with its currency, anything else as a number. */
export function formatAmount(value: number | null | undefined, unit: string | null, currency: string | null): string {
  return isMoney(unit) ? formatMoney(value, currency) : formatNumber(value ?? null);
}

/** "−12" or "+3": a difference of a count, with its sign. */
export function formatChange(diff: number): string {
  if (diff === 0) return "no change";
  return `${diff > 0 ? "+" : "−"}${formatNumber(Math.abs(diff))}`;
}

/** Cost first (the total before its parts), then the rest in the order the server gave. */
export function costFirst<T extends { field: string; unit: string | null }>(totals: T[]): T[] {
  const rank = (t: T) => {
    const cost = COST_FIELDS.indexOf(t.field);
    if (cost >= 0) return cost;
    return isMoney(t.unit) ? COST_FIELDS.length : COST_FIELDS.length + 1;
  };
  return totals
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map(({ t }) => t);
}

/** "Transport cost: −31,200 XAF" for money, "Transport trips: 12 → 2" for the rest; only what moves, cost first. */
export function changeWords(totals: TotalChange[], currency: string | null): string[] {
  return costFirst(totals.filter((t) => t.before !== t.after)).map((t) =>
    isMoney(t.unit)
      ? `${t.label}: ${formatMoneyChange(t.after - t.before, currency)} (${formatMoney(t.before, currency)} → ${formatMoney(t.after, currency)})`
      : `${t.label}: ${formatNumber(t.before)} → ${formatNumber(t.after)}`,
  );
}
