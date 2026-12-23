// Runs one query for lib/search.js, in a process of its own: a copy in memory, no files, no settings, one answer.
import { DatabaseSync } from "node:sqlite";
import { addDays, startOfWeek } from "./dates.js";

const { sql, tables, columns, maxRows } = JSON.parse(await new Response(process.stdin).text());
const db = new DatabaseSync(":memory:");
const fill = (name, names, rows) => {
  db.exec(`CREATE TABLE ${name} (${names.join(", ")})`);
  const insert = db.prepare(`INSERT INTO ${name} VALUES (${names.map(() => "?").join(",")})`);
  rows.forEach((r) => insert.run(...r));
};
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });
const about = new Map(), day = (d) => { if (!about.has(d)) about.set(d, [d, d.slice(0, 7), startOfWeek(d), weekday.format(new Date(d))]); return about.get(d); };
const between = function* (a, b) { for (let d = a, n = 0; d <= b && n < 4000; d = addDays(d, 1), n++) yield d; };
let out, isReading = false;
try {
  db.exec("BEGIN");
  Object.entries(columns).forEach(([name, names]) => fill(name, names, tables[name]));
  const start = columns.campaigns.indexOf("start_date"), end = columns.campaigns.indexOf("end_date"), days = tables.campaigns.flatMap((c) => [...between(c[start], c[end])].map((d) => [c[0], ...day(d)]));
  fill("campaign_days", ["campaign_id", "day", "month", "week_starting", "weekday"], days);
  const all = days.map((d) => d[1]).concat(tables.today[0]).sort();
  fill("calendar_days", ["day", "month", "week_starting", "weekday"], [...between(all[0], all.at(-1))].map(day));
  db.exec("COMMIT; PRAGMA query_only = ON; PRAGMA hard_heap_limit = 200000000;");
  // A SELECT cannot open another file, change anything or load code; only the first statement is ever run
  if (!/^\s*(select|with)\b/i.test(sql)) throw new Error("Write one SELECT statement");
  if (/\b(randomblob|zeroblob|printf|format|load_extension)\s*\(/i.test(sql)) throw new Error("This function is not available"); // they can fill the memory
  const query = db.prepare(sql), names = query.columns().map((c) => c.name), rows = [];
  if (!names.length) throw new Error("Write one SELECT statement");
  if (new Set(names).size < names.length) throw new Error("Give every column its own name");
  let more = false;
  isReading = true;
  for (const r of query.iterate()) { if (rows.length === maxRows) { more = true; break; } rows.push(names.map((n) => (r[n] instanceof Uint8Array ? null : typeof r[n] === "string" ? r[n].slice(0, 300) : typeof r[n] === "number" ? Math.round(r[n] * 100) / 100 : r[n]))); }
  out = { columns: names.map((n) => n.slice(0, 60)), rows, more };
} catch (e) { out = { error: isReading ? "The query failed while it was running" : String(e.message).slice(0, 300) }; } // an error met while reading can quote a campaign
process.stdout.write(JSON.stringify(out));
