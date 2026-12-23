// Reads a plan whose columns have other names than our template's. It guesses which column is which from the
// headings and the dates below them, without AI, and the person who sent the plan checks the guess.
import { parseCsv, readDate, readTable } from "./csv.js";

/** What a campaign needs, with the words that headings use for it. The first pattern is the surest. */
const WORDS = {
  name: [/^(campaign |activity )?(name|title)$/, /^(campaign|activity|event)s?$/, /\b(name|title|activity|description)\b/],
  category: [/^(category|type|programme|program|intervention)$/, /^(campaign|activity|programme|program) (type|category)$/, /\b(category|type|programme|program|intervention|disease|vaccine|antigen)\b/],
  districts: [/^districts?$/, /^(locations?|places?|where|areas?)$/, /\b(districts?|locations?|places?|areas?|region|geography|lga)\b/],
  start: [/^(start|start date|from|begins?|first day|date from|from date)$/, /\b(start|starts|starting|begin|begins|beginning|from|first day)\b/],
  end: [/^(end|end date|to|until|till|last day|date to|to date)$/, /\b(end|ends|ending|finish|until|till|to|last day)\b/],
  status: [/^status$/, /\bstatus\b/],
};
const FIELDS = Object.keys(WORDS), HEADINGS_WITHIN = 10; // a title or a logo may stand above the headings
const plain = (v) => String(v ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const guess = (header) => {
  const found = {}, taken = new Set(), headings = header.map(plain);
  for (let sure = 0; sure < 3; sure++) for (const field of FIELDS) {
    const pattern = WORDS[field][sure], at = field in found || !pattern ? -1 : headings.findIndex((h, i) => h && !taken.has(i) && pattern.test(h));
    if (at >= 0) { found[field] = at; taken.add(at); }
  }
  return found;
};
/** Where the headings are, what they say, and which column seems to be which. Null if this is not a table. */
const describe = ({ name, rows }) => {
  const wide = rows.filter((r) => r.filter((v) => v.trim()).length >= 3);
  if (wide.length < 2) return null;
  const tries = rows.slice(0, HEADINGS_WITHIN).map((row, header) => ({ header, found: guess(row) }));
  const best = tries.reduce((a, b) => (Object.keys(b.found).length > Object.keys(a.found).length ? b : a)), header = Object.keys(best.found).length >= 2 ? best.header : rows.indexOf(wide[0]), found = guess(rows[header]);
  const below = rows.slice(header + 1), width = Math.max(...rows.slice(header, header + 200).map((r) => r.length));
  const cells = (i) => below.map((r) => r[i]?.trim()).filter(Boolean), taken = () => new Set(Object.values(found));
  // Dates speak for themselves, whatever the heading says
  for (let i = 0; i < width; i++) {
    const missing = ["start", "end"].find((f) => !(f in found)), values = cells(i);
    if (missing && !taken().has(i) && values.length && values.filter(readDate).length > values.length / 2) found[missing] = i;
  }
  const columns = Array.from({ length: width }, (_, i) => ({ at: i, title: rows[header][i]?.trim().slice(0, 80) || `Column ${i + 1}`, sample: cells(i)[0]?.slice(0, 80) ?? "" })).filter((c) => rows[header][c.at]?.trim() || c.sample);
  return below.length && columns.length ? { name, header, count: below.length, columns, guess: found } : null;
};

/** A file that is text may be a table, with commas, semicolons or tabs between the cells. */
export const tableOf = (text) => {
  const line = text.slice(0, 5000).split("\n").find((l) => l.trim()) ?? "", mark = [",", ";", "\t"].reduce((a, b) => (line.split(b).length > line.split(a).length ? b : a));
  return parseCsv(text, mark);
};
/** The sheets that look like tables, the likeliest first. */
export const describeTables = (sheets) => sheets.map((s, sheet) => ({ sheet, ...describe(s) })).filter((s) => s.columns).sort((a, b) => Object.keys(b.guess).length - Object.keys(a.guess).length);

/** Reads the table with the columns that the person chose: {sheet, header, name, category, districts, start, end, status}. Returns {fatal} or {entries}. */
export const readChosen = (sheets, chosen, findDistrict) => {
  const table = describeTables(sheets).find((s) => s.sheet === chosen.sheet);
  const isColumn = (at) => table?.columns.some((c) => c.at === at);
  if (!table || !["name", "districts", "start", "end"].every((f) => isColumn(chosen[f])) || !["category", "status"].every((f) => chosen[f] == null || isColumn(chosen[f]))) return { fatal: "Choose a column for the name, the districts, the start date and the end date" };
  const rows = sheets[table.sheet].rows.slice(table.header + 1).map((row, i) => ({ line: table.header + i + 2, cells: FIELDS.map((f) => (chosen[f] == null ? "" : row[chosen[f]]?.trim() ?? "")) })).filter((r) => r.cells.filter(Boolean).length > 1); // a total or a note is not a campaign
  if (!rows.length) return { fatal: "There are no campaigns in these columns" };
  const read = readTable([["name", "category", "districts", "start_date", "end_date", "status"], ...rows.map((r) => r.cells)], findDistrict);
  return read.fatal ? read : { entries: read.entries.map((e, i) => ({ ...e, line: rows[i].line, source: "Imported plan" })) };
};
