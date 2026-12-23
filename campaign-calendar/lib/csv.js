import { daysBetween, isDay } from "./dates.js";

export const COLUMNS = ["reference", "name", "category", "districts", "start_date", "end_date", "status", "source_system", "microplan_link"];
export const STATUSES = ["planned", "confirmed", "completed", "cancelled"];
const MAX_ROWS = 200, MAX_DAYS = 730;

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export const parseCsv = (text) => {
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
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim()));
};

/** Accepts ISO dates and day-first dates, which is how spreadsheets here are usually saved. */
export const readDate = (value) => {
  const v = (value || "").trim();
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  const day = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v;
  return isDay(day) ? day : null;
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
  if (!start) errors.push("Start date is missing or not a date (use YYYY-MM-DD or DD/MM/YYYY)");
  if (!end) errors.push("End date is missing or not a date (use YYYY-MM-DD or DD/MM/YYYY)");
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
  return { value: { name, category, source, start, end, status, ...(input.microplan === undefined ? {} : { microplan: link && readLink(link) }), reference: text(input.reference, 80), districts: [...new Set(asked.map(findDistrict))] } };
};

export const readCampaignCsv = (text, findDistrict, today = null) => {
  const [header = [], ...rows] = parseCsv(text);
  const cols = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = ["name", "category", "districts", "start_date", "end_date"].filter((c) => !cols.includes(c));
  if (missing.length) return { fatal: `Missing column: ${missing.join(", ")}` };
  if (rows.length > MAX_ROWS) return { fatal: `At most ${MAX_ROWS} rows per file` };
  const seen = new Map();
  return {
    rows: rows.map((cells, i) => {
      const r = Object.fromEntries(cols.map((c, n) => [c, cells[n] ?? ""]));
      const result = validateCampaign({ ...r, start: r.start_date, end: r.end_date, source: r.source_system || "CSV import", microplan: r.microplan_link, districts: r.districts.split(/[;|]/) }, findDistrict, today);
      if (result.value) {
        // Without a reference, the name, start and districts identify the campaign, so repeating an import is safe
        const v = result.value;
        v.reference ||= [v.name.toLowerCase(), v.start, ...[...v.districts].sort()].join("|");
        if (seen.has(v.reference)) return { line: i + 2, name: r.name, errors: [`Same campaign as line ${seen.get(v.reference)}. Give each row its own reference`] };
        seen.set(v.reference, i + 2);
      }
      return { line: i + 2, name: r.name, ...result };
    }),
  };
};
