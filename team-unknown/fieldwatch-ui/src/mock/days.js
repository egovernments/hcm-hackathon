// The sample day is written once, for 12 June 2026. An earlier campaign shows the same kind of day on its own date, so
// the mock moves the times in its answers back, and the ones in the requests forward again.

const DAY_MS = 86_400_000;
// Only times near one of the sample days move: not the real time of an answer, and not a count.
const FROM = Date.parse("2026-05-01T00:00:00Z");
const UNTIL = Date.parse("2026-07-01T00:00:00Z");
const near = (ms) => ms >= FROM && ms < UNTIL;

const moveText = (text, days) => text.replace(/(?<!\d)\d{4}-\d\d-\d\d(?!\d)/g, (day) => {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return near(ms) ? new Date(ms + days * DAY_MS).toISOString().slice(0, 10) : day;
});

/** `value` with every time in it `days` later: epoch ms, "2026-06-12" and the day of an instant in a text. */
export function daysMoved(value, days) {
  if (!days || value == null) return value;
  if (typeof value === "number") return near(value) ? value + days * DAY_MS : value;
  if (typeof value === "string") return moveText(value, days);
  if (Array.isArray(value)) return value.map((v) => daysMoved(v, days));
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, daysMoved(v, days)]));
  return value;
}
