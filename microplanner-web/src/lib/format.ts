// Showing a value of unknown shape (a check's expected value, a change log's before and after) as short text.

import { formatNumber, plural } from "../labels";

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

/** 95 → "1 h 35 min"; more than a day → "2 days 3 h". */
export function formatMinutes(minutes: number): string {
  if (minutes < 1) return "less than a minute";
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60];
  const parts = days ? [plural(days, "day"), hours && `${hours} h`] : [hours && `${hours} h`, rest && `${rest} min`];
  return parts.filter(Boolean).join(" ");
}
