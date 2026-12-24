const FIELDS = ["calls", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costEstimate", "fallbackCalls", "failedCalls", "refusedCalls"];

/** The sum of each figure over the usage rows given. */
export const usageTotals = (rows) =>
  Object.fromEntries(FIELDS.map((field) => [field, rows.reduce((sum, row) => sum + (row[field] || 0), 0)]));
