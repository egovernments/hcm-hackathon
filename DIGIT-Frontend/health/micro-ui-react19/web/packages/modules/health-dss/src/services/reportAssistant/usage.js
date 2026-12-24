import { RA } from "../../configs/reportAssistant/keys";

const FIELDS = ["calls", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costEstimate", "fallbackCalls", "failedCalls", "refusedCalls"];

/** Only audit roles see the AI usage. */
export const canSeeUsage = (context) => context.features.includes("AUDIT");

/** The sum of each figure over the usage rows given. */
export const usageTotals = (rows) =>
  Object.fromEntries(FIELDS.map((field) => [field, rows.reduce((sum, row) => sum + (row[field] || 0), 0)]));

const TASKS = { CHAT: RA.AI_TASK_CHAT, WORDING: RA.AI_TASK_WORDING };

/** What a usage row's key is called on screen. */
export const usageKeyLabel = (groupBy, key, { me, t, locale }) => {
  if (groupBy === "USER") {
    if (!key) return t(RA.AI_SCHEDULED);
    return key === me ? t(RA.AI_YOU) : `${t(RA.AI_GROUP_USER)} ${key.slice(0, 8)}`;
  }
  if (!key) return "—";
  if (groupBy === "TASK") return TASKS[key] ? t(TASKS[key]) : key;
  // The day is a UTC day, so it is formatted in UTC to stay the same date everywhere.
  if (groupBy === "DAY") return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(key));
  return key;
};
