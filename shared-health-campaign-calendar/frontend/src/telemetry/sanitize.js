import { COMMON_PARAMS, EVENT_PARAMS } from "./events";

const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const MAX_VALUE_LENGTH = 100; // GA4 limit for event parameter values

const cleanValue = (value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value !== "string") return undefined; // no objects or arrays
  if (EMAIL_LIKE.test(value)) return undefined; // never send anything that looks like an email
  return value.slice(0, MAX_VALUE_LENGTH);
};

/**
 * Keeps only the parameters allowed for this event, and only safe primitive values.
 * Returns null when the event is not in the catalog, so it is not sent at all.
 */
export const sanitizeEvent = (name, params = {}) => {
  const allowed = EVENT_PARAMS[name];
  if (!allowed) return null;
  const keys = new Set([...allowed, ...COMMON_PARAMS]);
  return Object.entries(params).reduce((acc, [key, value]) => {
    if (!keys.has(key)) return acc;
    const clean = cleanValue(value);
    if (clean !== undefined) acc[key] = clean;
    return acc;
  }, {});
};

/** Page paths are sent without the query string or hash, which may hold search text. */
export const sanitizePath = (path = "") => path.split(/[?#]/)[0];
