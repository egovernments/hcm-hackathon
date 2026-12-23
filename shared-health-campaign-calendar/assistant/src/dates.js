// Dates are plain days (YYYY-MM-DD). HCM sends moments in time, so they are turned into the day they fall on there.
const DAY = 86400000;

export function isDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}
export const toNumber = (day) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
export const toDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (day, n) => toDay(toNumber(day) + n);
export const daysBetween = (from, to) => toNumber(to) - toNumber(from);

export function dayInZone(epochMs, timeZone) {
  if (!Number.isFinite(epochMs) || epochMs <= 0 || epochMs > 8.64e15) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epochMs));
}
// HCM and databases save a day as midnight where the person sat, and that is not always the calendar's own zone.
// Midnight anywhere from 11 hours behind UTC to 13 ahead gives back the day that was picked. Other moments use the zone.
export function dayPicked(value, timeZone, side = 'start') {
  if (typeof value === 'string') { if (isDay(value)) return value; value = Date.parse(value); }
  if (!Number.isFinite(value) || value <= 0 || value > 8.64e15) return null;
  const lastSecond = side === 'end' && [59, 1799, 3599, 2699].includes(Math.floor(value / 1000) % 3600);
  const moment = lastSecond ? (Math.floor(value / 1000) + 1) * 1000 : value;
  if (moment % 900000) return dayInZone(value, timeZone);
  const n = Math.floor(moment / DAY) + (moment % DAY >= 11 * 3600000 ? 1 : 0);
  return toDay(lastSecond ? n - 1 : n);
}
export const today = (timeZone, now = Date.now()) => dayInZone(now, timeZone);

// The days two periods share, or null.
export function overlap(aStart, aEnd, bStart, bEnd) {
  const start = aStart > bStart ? aStart : bStart;
  const end = aEnd < bEnd ? aEnd : bEnd;
  return start <= end ? { start, end, days: daysBetween(start, end) + 1 } : null;
}
