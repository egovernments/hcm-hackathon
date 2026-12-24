import { daysBetween, isDay } from "./dates.js";

export const COLUMNS = ["reference", "name", "category", "districts", "start_date", "end_date", "status", "source_system", "microplan_link"];
export const STATUSES = ["planned", "confirmed", "completed", "cancelled"];
const MAX_ROWS = 200, MAX_DAYS = 730;

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. `mark` is what separates the cells. */
export const parseCsv = (text, mark = ",") => {
  const rows = [];
  let row = [], field = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (s[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === mark) { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim()));
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Accepts ISO dates, day-first dates such as 22/01/2027, and dates with a month's name such as 22-Jan-27. */
export const readDate = (value) => {
  const v = String(value ?? "").trim(), pad = (n) => String(n).padStart(2, "0");
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/), named = v.match(/^(\d{1,2})[\s-]([a-z]{3,9})\.?[\s,-]+(\d{2}|\d{4})$/i);
  const month = named && MONTHS.indexOf(named[2].slice(0, 3).toLowerCase()) + 1;
  const day = m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : month ? `${named[3].padStart(4, "20")}-${pad(month)}-${pad(named[1])}` : v;
  return isDay(day) ? day : null;
};
/** 01/22/2027 can only be month first. Then the file's other dates are too, unless one can only be day first. */
const isMonthFirst = (dates) => {
  const parts = dates.map((d) => d.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}$/)).filter(Boolean);
  return parts.some((p) => Number(p[2]) > 12) && !parts.some((p) => Number(p[1]) > 12);
};

const AMBIGUOUS = Symbol("ambiguous");
/** Finds a district by code, by name, or by "Name (State)" when two states share a name. */
export const districtFinder = (districts) => {
  const index = new Map();
  const key = (v) => String(v).trim().toLowerCase();
  districts.forEach((d) => [d.name, `${d.name} (${d.state})`].forEach((k) => index.set(key(k), index.has(key(k)) && index.get(key(k)) !== d.code ? AMBIGUOUS : d.code)));
  districts.forEach((d) => index.set(key(d.code), d.code));
  return (value) => index.get(key(value)) || null;
};

/** A link to the organisation's own microplan. Only https, and no user name or password inside it. */
export const readLink = (value) => {
  try { const u = new URL(value); return u.protocol === "https:" && !u.username && !u.password && value.length <= 500 ? u.href : null; } catch { return null; }
};

const dateProblem = (which, value) => (String(value ?? "").trim() ? `${which} date is not a date (use YYYY-MM-DD or DD/MM/YYYY)` : `${which} date is missing`);
/** One set of rules for the form, the import and the API. Returns {value} or {errors}. */
export const validateCampaign = (input, findDistrict, today = null) => {
  const errors = [];
  const text = (v, max) => String(v ?? "").trim().slice(0, max);
  const name = text(input.name, 120), category = text(input.category, 80), source = text(input.source, 60) || "Manual entry";
  const start = readDate(input.start), end = readDate(input.end);
  const status = text(input.status, 20).toLowerCase() || "planned";
  const asked = (Array.isArray(input.districts) ? input.districts : []).map((d) => text(d, 120)).filter(Boolean);
  if (!name) errors.push("Name is missing");
  if (!category) errors.push("Category is missing");
  if (!start) errors.push(dateProblem("Start", input.start));
  if (!end) errors.push(dateProblem("End", input.end));
  if (start && end && end < start) errors.push("End date is before the start date");
  if (start && end && daysBetween(start, end) > MAX_DAYS) errors.push(`A campaign can last at most ${MAX_DAYS} days`);
  if (!STATUSES.includes(status)) errors.push(`Status must be one of: ${STATUSES.join(", ")}`);
  if (today && status === "completed" && start > today) errors.push("A campaign cannot be completed before it starts");
  if (/^hcm$/i.test(source)) errors.push("Source HCM is reserved for campaigns read from HCM");
  if (!asked.length) errors.push("At least one district is needed");
  const link = String(input.microplan ?? "").trim();
  if (link && !readLink(link)) errors.push("Microplan link must be a full address that starts with https://");
  const unknown = asked.filter((d) => !findDistrict(d));
  if (unknown.length) errors.push(`Unknown district: ${unknown.join(", ")}`);
  const ambiguous = asked.filter((d) => findDistrict(d) === AMBIGUOUS);
  if (ambiguous.length) errors.push(`More than one district is called ${ambiguous.join(", ")}. Write it as "Name (State)"`);
  if (errors.length) return { errors };
  // Left out when it was not sent, so an older file does not erase a saved link
  return { value: { name, category, source, start, end, status, ...(input.microplan === undefined ? {} : { microplan: link && readLink(link) }), ...(text(input.moveReason, 200) ? { moveReason: text(input.moveReason, 200) } : {}), reference: text(input.reference, 80), districts: [...new Set(asked.map(findDistrict))] } };
};

const columnsOf = (header = []) => header.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
const missingFrom = (header) => ["name", "category", "districts", "start_date", "end_date"].filter((c) => !columnsOf(header).includes(c));
/** Whether a table uses our template's columns. If not, `columns.js` guesses what its columns mean. */
export const isTemplate = (rows) => rows.length > 0 && !missingFrom(rows[0]).length;

/** Turns a table in our template's columns into entries to check. Returns {fatal} or {entries}. */
export const readTable = ([header = [], ...rows], findDistrict) => {
  const cols = columnsOf(header), missing = missingFrom(header);
  if (missing.length) return { fatal: `Missing column: ${missing.join(", ")}` };
  if (rows.length > MAX_ROWS) return { fatal: `At most ${MAX_ROWS} rows per file` };
  const records = rows.map((cells) => Object.fromEntries(cols.map((c, n) => [c, cells[n] ?? ""])));
  const monthFirst = isMonthFirst(records.flatMap((r) => [r.start_date, r.end_date]));
  const day = (v) => (monthFirst ? v.trim().replace(/^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/, "$3$2$1$2$4") : v);
  // A comma also separates districts, unless it is part of one's name
  const split = (v) => v.split(/[;|\n]/).flatMap((d) => (findDistrict(d) ? [d] : d.split(",")));
  return { entries: records.map((r, i) => ({
    line: i + 2, name: r.name, category: r.category, start: day(r.start_date), end: day(r.end_date), districts: split(r.districts), status: r.status, source: r.source_system, reference: r.reference, microplan: r.microplan_link,
  })) };
};

/** Checks each entry. Without a reference, the name, start and districts say which campaign it is, so one of them can appear only once. */
export const checkEntries = (entries, findDistrict, today = null) => {
  const seen = new Map();
  return entries.map((entry, i) => {
    const line = entry.line ?? i + 1, result = validateCampaign({ ...entry, source: entry.source || "CSV import" }, findDistrict, today);
    if (result.value && !entry.skip) {
      const v = result.value, key = v.reference || [v.name.toLowerCase(), v.start, ...[...v.districts].sort()].join("|");
      if (seen.has(key)) return { line, name: entry.name, errors: [`Same campaign as line ${seen.get(key)}. Change one of them, or give each row its own reference`] };
      seen.set(key, line);
    }
    return { line, name: entry.name, ...result };
  });
};

export const readCampaignCsv = (text, findDistrict, today = null) => {
  const { fatal, entries } = readTable(parseCsv(text), findDistrict);
  return fatal ? { fatal } : { rows: checkEntries(entries, findDistrict, today) };
};
