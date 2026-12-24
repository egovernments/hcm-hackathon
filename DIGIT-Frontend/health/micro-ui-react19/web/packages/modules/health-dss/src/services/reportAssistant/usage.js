const FIELDS = ["calls", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costEstimate", "fallbackCalls", "failedCalls", "refusedCalls"];

/** Only audit roles see the AI usage. */
export const canSeeUsage = (context) => context.features.includes("AUDIT");

/** The sum of each figure over the usage rows given. */
export const usageTotals = (rows) =>
  Object.fromEntries(FIELDS.map((field) => [field, rows.reduce((sum, row) => sum + (row[field] || 0), 0)]));
