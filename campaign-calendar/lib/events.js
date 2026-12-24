// Reads the events of an online calendar (an ICS file, RFC 5545) as possible campaigns. An event has a name and dates,
// but seldom says the district or the type of campaign, so those are looked for in its text and its owner checks them.
import { createHash } from "node:crypto";
import { addDays, dayInZone, daysBetween, isDay } from "./dates.js";

const TYPES = [
  [/\bbed ?nets?\b|\bllins?\b|\bitns?\b|mosquito nets?/i, "Bednet distribution"], [/\bsmc\b|malaria chemo/i, "Seasonal malaria chemoprevention"], [/polio|\bopv\b/i, "Polio"],
  [/measles|rubella/i, "Measles-rubella"], [/\bvitamin a\b|\bvit\.? ?a\b/i, "Vitamin A"], [/de-?worm/i, "Deworming"], [/\bmda\b|mass drug/i, "Mass drug administration"],
  [/nutrition/i, "Nutrition screening"], [/cholera/i, "Cholera vaccination"], [/\bhpv\b/i, "HPV vaccination"],
];
const typeIn = (...texts) => texts.map((t) => TYPES.find(([re]) => re.test(t))?.[1]).find(Boolean) || "";

export const isCalendar = (file) => /^\s*BEGIN:VCALENDAR/i.test(Buffer.from(file.subarray(0, 200)).toString("utf8").replace(/^\uFEFF/, ""));

const plain = (v) => v.replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? "\n" : c)).trim();
const LINE = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^;:"]*))*):(.*)$/;
/** The properties of each event. What is nested in one, such as a reminder, is left out. */
const eventsIn = (text) => {
  const events = [], open = [];
  for (const line of text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const [, name, params, value] = LINE.exec(line) || [];
    if (!name) continue;
    const key = name.toUpperCase();
    if (key === "BEGIN") { open.push(value.trim().toUpperCase()); if (open.at(-1) === "VEVENT") events.push({}); }
    else if (key === "END") open.pop();
    else if (open.at(-1) === "VEVENT") events.at(-1)[key] ??= { value, params: params.toUpperCase() };
  }
  return events;
};

/** The day of a date or a time. A time in UTC is told in the calendar's own zone; any other time is already local. */
const readTime = (p, timeZone) => {
  const [, y, m, d, hour, min, sec, utc] = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(p?.value.trim() ?? "") || [];
  if (!y || !isDay(`${y}-${m}-${d}`)) return null;
  if (!utc) return { day: `${y}-${m}-${d}`, time: hour ? hour + min + sec : "", ms: Date.UTC(y, m - 1, d, hour || 0, min || 0) };
  const ms = Date.UTC(y, m - 1, d, hour, min, sec), time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(ms).replace(/:/g, "");
  return { day: dayInZone(ms, timeZone), time, ms };
};
/** How long, for example P5D or PT8H, in minutes. */
const readLength = (v = "") => { const [, w, d, h, m] = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(v.trim()) || []; return (((Number(w) || 0) * 7 + (Number(d) || 0)) * 24 + (Number(h) || 0)) * 60 + (Number(m) || 0); };
const lastDay = (event, first, timeZone) => {
  const end = readTime(event.DTEND, timeZone), wholeDays = !first.time;
  // The end is the first moment after the event, so midnight still belongs to the day before
  if (end) return end.day > first.day && (!end.time || end.time === "000000") ? addDays(end.day, -1) : end.day;
  const minutes = readLength(event.DURATION?.value), from = wholeDays ? 0 : Number(first.time.slice(0, 2)) * 60 + Number(first.time.slice(2, 4));
  return minutes ? addDays(first.day, Math.floor((from + minutes - 1) / 1440)) : first.day;
};

/**
 * Events as [{reference, name, start, end, cancelled, category, districts, note, likely}], soonest first. `likely` is false for what looks
 * like a meeting or a private event. Repeating events are left out, and so are this calendar's own.
 */
export const readEvents = (text, { timeZone, districts, findDistrict }) => {
  const letters = "\\p{L}\\p{N}", named = [...new Set(districts.map((d) => d.name))].filter((n) => typeof findDistrict(n) === "string").sort((a, b) => b.length - a.length).map((n) => [new RegExp(`(?<![${letters}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![${letters}])`, "giu"), findDistrict(n)]);
  // The longest name first, and each word once, so that "Bellary North" is not also read as "Bellary"
  const placesIn = (words) => [...new Set(named.flatMap(([re, code]) => { const left = words.replace(re, "\n"), isThere = left !== words; words = left; return isThere ? [code] : []; }))];
  const seen = new Set();
  return eventsIn(text).flatMap((event) => {
    const uid = event.UID?.value.trim() ?? "", first = readTime(event.DTSTART, timeZone);
    if (!uid || !first || seen.has(uid) || event.RRULE || event.RDATE || event["RECURRENCE-ID"] || uid.endsWith("@campaign-calendar")) return [];
    seen.add(uid);
    const [title, place, about] = ["SUMMARY", "LOCATION", "DESCRIPTION"].map((k) => plain(event[k]?.value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
    const start = first.day, end = lastDay(event, first, timeZone), days = daysBetween(start, end) + 1, category = typeIn(title, about);
    const found = placesIn(`${title}\n${place}\n${about}`);
    return [{
      reference: `ics-${createHash("sha256").update(uid).digest("hex").slice(0, 32)}`, name: title.slice(0, 120) || "Untitled event", start, end, cancelled: /^cancelled$/i.test(event.STATUS?.value.trim() ?? ""),
      category, districts: found, note: [place, about].filter(Boolean).join(". ").slice(0, 200), likely: (!first.time || days > 1) && Boolean(category || found.length || days > 1),
    }];
  }).sort((a, b) => a.start.localeCompare(b.start));
};
