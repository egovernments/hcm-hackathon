// Reading what a person typed into a form field. One place, so every form accepts the same input.

export interface Position {
  latitude: number;
  longitude: number;
}

/** A number, or null when the field is empty or not a number. */
export function parseNumber(text: string): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** A whole number above zero (people, households), or null. */
export function parseCount(text: string): number | null {
  const n = parseNumber(text);
  return n !== null && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Latitude and longitude typed in two fields.
 * - both empty: `null` (no position given)
 * - one empty, not a number, or out of range: `"invalid"`
 */
export function parsePosition(lat: string, lon: string): Position | null | "invalid" {
  if (lat.trim() === "" && lon.trim() === "") return null;
  const latitude = parseNumber(lat);
  const longitude = parseNumber(lon);
  if (latitude === null || longitude === null) return "invalid";
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return "invalid";
  return { latitude, longitude };
}
