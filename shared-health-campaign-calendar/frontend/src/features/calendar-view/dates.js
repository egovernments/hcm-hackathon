/**
 * Calendar dates as whole day numbers (days since 1 Jan 1970), so adding a day is `+ 1` and
 * nothing shifts with time zones or daylight saving. Names of months and weekdays come from
 * Intl in the reader's language.
 */
export const DAY_MS = 86_400_000;

/** Day number of a UTC calendar date. Month is 0-based and may overflow, like Date.UTC. */
export const mk = (y, m, d) => Math.round(Date.UTC(y, m, d) / DAY_MS);

/**
 * Day number of a date given as:
 *  - an ISO date "2027-03-01" (a calendar date, no time zone), or
 *  - epoch milliseconds. The calendar's own forms save a day as its midday UTC (dayMs in console/addCampaign.js),
 *    which is that day. Other systems save a whole day as its first or last moment where it was entered, and
 *    that is not always this browser's time zone, so midnight anywhere gives the day that was meant. Any other
 *    moment is the local calendar date in this browser.
 * Returns null for anything else.
 */
export const toDay = (value) => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return mk(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
  }
  const ms = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  // Midday UTC, as the calendar's forms save it. (Midnight at UTC+12 is the same moment; no country on the calendar is there.)
  if (ms % DAY_MS === 12 * 3_600_000) return Math.floor(ms / DAY_MS);
  const lastMoment = Math.floor(ms / 1000) % 900 === 899;
  const midnight = lastMoment ? (Math.floor(ms / 1000) + 1) * 1000 : ms;
  if (midnight % 900_000 === 0) {
    const day = Math.floor(midnight / DAY_MS) + (midnight % DAY_MS >= 11 * 3_600_000 ? 1 : 0);
    return lastMoment ? day - 1 : day;
  }
  const d = new Date(ms);
  return mk(d.getFullYear(), d.getMonth(), d.getDate());
};

export const fromDay = (n) => new Date(n * DAY_MS);

/** Today in this browser's time zone. */
export const todayDay = (now = new Date()) => mk(now.getFullYear(), now.getMonth(), now.getDate());

/** Parts of a day number. `wd` is the weekday with Monday = 0. */
export const parts = (n) => {
  const d = fromDay(n);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: (d.getUTCDay() + 6) % 7 };
};

export const isoOf = (n) => fromDay(n).toISOString().slice(0, 10);

/** "en_IN" (DIGIT style) to "en-IN" (BCP 47). Unknown values fall back to English. */
export const toLocale = (language) => {
  const tag = String(language || "en").replace("_", "-");
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([tag]).length ? tag : "en";
  } catch {
    return "en";
  }
};

const cache = new Map();
const formatter = (locale, options) => {
  const key = `${locale}|${JSON.stringify(options)}`;
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }));
  return cache.get(key);
};

export const monthName = (m, locale, width = "long") => formatter(locale, { month: width }).format(Date.UTC(2024, m, 1));

/** Weekday name with Monday = 0. 1 Jan 2024 was a Monday. */
export const weekdayName = (wd, locale, width = "short") => formatter(locale, { weekday: width }).format(Date.UTC(2024, 0, 1 + wd));

/** "1 Mar 2027", or "1 Mar" without the year. */
export const fmt = (n, locale, withYear = true) =>
  formatter(locale, { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) }).format(fromDay(n));

/** "1–5 Mar 2027", "28 Feb – 3 Mar 2027", or one date when both ends are the same day. */
export const fmtRange = (a, b, locale) => {
  if (a === b) return fmt(a, locale);
  const f = formatter(locale, { day: "numeric", month: "short", year: "numeric" });
  return typeof f.formatRange === "function" ? f.formatRange(fromDay(a), fromDay(b)) : `${f.format(fromDay(a))} – ${f.format(fromDay(b))}`;
};

/** "Monday, 1 March 2027" */
export const fmtLong = (n, locale) =>
  formatter(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(fromDay(n));

/** "Mon, 1 Mar 2027", for the Date field. */
export const fmtField = (n, locale) => {
  // "Wed, 23 Dec 2026" in every English: the browser's own order would give "Wed, 23 Dec, 2026" or "Wed, Dec 23, 2026".
  const p = Object.fromEntries(
    formatter(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" })
      .formatToParts(fromDay(n))
      .map((x) => [x.type, x.value]),
  );
  return `${p.weekday}, ${p.day} ${p.month} ${p.year}`;
};

/** "March 2027" */
export const fmtMonth = (n, locale) => formatter(locale, { month: "long", year: "numeric" }).format(fromDay(n));

/** First day (Monday) of the week holding day n. */
export const weekStart = (n) => n - parts(n).wd;
