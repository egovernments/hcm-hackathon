// Days are "YYYY-MM-DD" strings: they sort correctly and have no time zone.
export const addDays = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
/** A real day from 2000 to 2099. Other years are typing mistakes, and break calendar files. */
export const isDay = (v) => typeof v === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const dayInZone = (epoch, timeZone) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Number(epoch)));
/** The moment a clock in that time zone shows this day and time. */
export const momentInZone = (day, time, timeZone) => {
  const asUtc = Date.parse(`${day}T${time}Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(asUtc).map((x) => [x.type, x.value]));
  return asUtc - (Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - asUtc);
};
/** "22 Jan 2027", for text that people read. */
const readableFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const readable = (day) => readableFormat.format(new Date(day));
export const readableRange = (a, b) => (a === b ? readable(a) : `${readable(a)} to ${readable(b)}`);
/** The Monday on or before a day. */
export const startOfWeek = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
