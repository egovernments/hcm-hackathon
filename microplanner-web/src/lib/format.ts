// Showing a value of unknown shape (a check's expected value, a change log's before and after) as short text.

import { formatNumber } from "../labels";

/** `null` → "—"; a number or code → its label; an object → "key value, key value". */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (Array.isArray(value)) return value.map(formatValue).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, v]) => `${key.replace(/_/g, " ")} ${formatValue(v)}`)
      .join(", ");
  }
  return formatNumber(value);
}

/** "+15.6%", "−3%": a difference in percent, with its sign. */
export function formatPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : rounded < 0 ? "−" : ""}${formatNumber(Math.abs(rounded))}%`;
}
