// What is in this Parquet file, in plain words, and one question over it. The same code runs in the browser (DuckDB-WASM) and on the server.
//   ask(sql) -> rows as objects;  file = the file's name inside DuckDB
// describe() reads the file's own summary (its footer) and the first rows. It never reads the whole file, so size hardly matters.
const lit = (s) => `'${String(s).replaceAll("'", "''")}'`, id = (s) => `"${String(s).replaceAll('"', '""')}"`;
const n = (v) => v === null || v === undefined ? null : Number(v);
const PLACE = /^(country|nation|region|state|county|province|zone|lga|district|sub.?county|ward|village|settlement|community|locality|facility|health.?facility|hf|site|city|town)(.?name)?$/i;
const PERSON = /(^|_)(first|last|full|given|family|sur|father|mother|head|child|patient|caregiver|user|staff|worker)_?name|^name$|phone|mobile|e.?mail|address$|(^|_)(dob|nin|ssn|bvn|passport|national_?id)($|_)|birth|signature|photo/i;
const CODE = /(^|_)(id|uuid|guid|code|key|ref|reference|number|no|sha|hash)$|id$|^waybill/i;
const DAYS = /date|day|month|week|year|time|created|updated|_at$|_on$/i;
const LAT = /^(lat|latitude|gps_lat|y)$/i, LON = /^(lon|lng|long|longitude|gps_lon|x)$/i;

export async function describe(ask, file, { places = [], meaning = {} } = {}) {
  const f = lit(file), known = new Set(places.map((p) => p.toLowerCase()));
  const schema = (await ask(`DESCRIBE SELECT * FROM read_parquet(${f})`)).map((c) => ({ name: c.column_name, type: c.column_type }));
  const size = (await ask(`SELECT num_rows AS rows, num_row_groups AS groups FROM parquet_file_metadata(${f})`))[0], rows = n(size.rows);
  // Text and nested columns keep no min and max worth showing; blanks are counted for every column.
  const stats = Object.fromEntries((await ask(`SELECT path_in_schema AS c, CASE WHEN count(stats_null_count) = count(*) THEN sum(stats_null_count) END AS blanks, sum(total_compressed_size) AS bytes FROM parquet_metadata(${f}) GROUP BY 1`)).map((r) => [r.c, r]));
  const simple = schema.filter((c) => !/[\[(]|STRUCT|MAP|BLOB/.test(c.type) || /^DECIMAL/.test(c.type));
  const ranged = simple.filter((c) => /INT|DOUBLE|FLOAT|DECIMAL|DATE|TIMESTAMP/.test(c.type));
  // min() and max() alone are answered from the footer when the file has those numbers, without reading rows.
  const ends = ranged.length ? (await ask(`SELECT ${ranged.map((c, i) => `min(${id(c.name)})::VARCHAR AS a${i}, max(${id(c.name)})::VARCHAR AS b${i}`).join(", ")} FROM read_parquet(${f})`))[0] : {};
  const sampled = Math.min(rows, 20000);
  const seen = simple.length && rows ? (await ask(`SELECT ${simple.map((c, i) => `count(DISTINCT ${id(c.name)}) AS d${i}, count(${id(c.name)}) AS k${i}, (list(DISTINCT left(${id(c.name)}::VARCHAR, 40)) FILTER (${id(c.name)} IS NOT NULL))[1:40]::JSON::VARCHAR AS v${i}`).join(", ")} FROM (SELECT * FROM read_parquet(${f}) LIMIT ${sampled})`))[0] : {};
  const columns = schema.map((c) => {
    const s = stats[c.name], i = simple.indexOf(c), r = ranged.indexOf(c), distinct = i < 0 ? null : n(seen[`d${i}`]), filled = i < 0 ? null : n(seen[`k${i}`]);
    let values = i < 0 || !rows ? [] : JSON.parse(seen[`v${i}`] ?? "[]") ?? [];
    const number = /INT|DOUBLE|FLOAT|DECIMAL/.test(c.type), min = r < 0 ? null : ends[`a${r}`], max = r < 0 ? null : ends[`b${r}`];
    const ms = /INT/.test(c.type) && Number(min) > 9.4e11 && Number(max) < 4.1e12, sec = /INT/.test(c.type) && DAYS.test(c.name) && Number(min) > 9.4e8 && Number(max) < 4.1e9;
    const isoText = c.type === "VARCHAR" && values.length && values.every((v) => /^\d{4}-\d\d-\d\d/.test(v));
    const placeShare = values.length ? values.filter((v) => known.has(v.toLowerCase())).length / values.length : 0;
    let kind = "words";
    if (PERSON.test(c.name) && !/^(birth_?weight)$/i.test(c.name)) kind = "personal";
    else if (/DATE|TIMESTAMP/.test(c.type) || ms || sec || isoText) kind = "date";
    else if (c.type === "BOOLEAN") kind = "yesno";
    else if (number && (LAT.test(c.name) && Math.abs(min) <= 90 && Math.abs(max) <= 90 || LON.test(c.name) && Math.abs(min) <= 180 && Math.abs(max) <= 180)) kind = "position";
    else if (c.type === "VARCHAR" && (PLACE.test(c.name) || placeShare > .6)) kind = "place";
    else if (CODE.test(c.name)) kind = "code";
    else if (number) kind = "measure";
    else if (c.type === "VARCHAR" && filled && distinct > 200 && distinct / filled > .5) kind = "code";
    else if (c.type === "VARCHAR") kind = distinct <= 60 ? "group" : "words";
    else kind = "other";
    if (kind === "personal") values = [];
    const asDay = (v) => v === null ? null : ms ? new Date(Number(v)).toISOString().slice(0, 10) : sec ? new Date(Number(v) * 1000).toISOString().slice(0, 10) : String(v).slice(0, 10);
    const lo = kind === "personal" ? null : kind === "date" ? (isoText ? [...values].sort()[0]?.slice(0, 10) : asDay(min)) : number ? n(min) : null, hi = kind === "personal" ? null : kind === "date" ? (isoText ? [...values].sort().at(-1)?.slice(0, 10) : asDay(max)) : number ? n(max) : null;
    return { name: c.name, type: c.type, meaning: meaning[c.name] ?? null, kind, unit: ms ? "ms" : sec ? "s" : isoText ? "text" : null, blanks: s?.blanks === undefined || s.blanks === null ? null : n(s.blanks), min: lo ?? null, max: hi ?? null, distinct, allSeen: rows <= sampled, bytes: s ? n(s.bytes) : null,
      examples: ["measure", "date", "position", "yesno"].includes(kind) ? [] : values.slice(0, 4) };
  });
  return { rows, groups: n(size.groups), sampled, columns, warnings: warnings(columns, rows) };
}
function warnings(columns, rows) {
  const out = [], names = (k) => columns.filter((c) => c.kind === k).map((c) => c.name);
  if (names("personal").length) out.push({ kind: "warning", title: "May be about people", text: `${names("personal").join(", ")}. We don't show these or use them in questions. Remove them before you share the file.` });
  const empty = columns.filter((c) => rows && c.blanks === rows).map((c) => c.name); if (empty.length) out.push({ kind: "info", title: "Empty columns", text: empty.join(", ") });
  const today = new Date().toISOString().slice(0, 10), late = columns.filter((c) => c.kind === "date" && c.max > today).map((c) => c.name); if (late.length) out.push({ kind: "info", title: "Dates in the future", text: late.join(", ") });
  return out;
}

export const KINDS = { place: "Place", date: "Date", measure: "Number", group: "Group", yesno: "Yes or no", code: "Code", position: "Map position", words: "Text", personal: "May be personal", other: "Other" };
export const splitsOf = (d) => d.columns.filter((c) => ["place", "date", "group", "yesno"].includes(c.kind) && c.distinct !== 0);
export const measuresOf = (d) => d.columns.filter((c) => c.kind === "measure");
/** A sensible first question: the most useful split, and a count. Counting rows is always true; adding up a column may not be. */
export function firstQuestion(d) {
  const s = splitsOf(d), score = (c) => (c.kind === "place" ? 40 : c.kind === "group" ? 25 : c.kind === "date" ? 20 : 5) + (c.distinct >= 3 && c.distinct <= 30 ? 20 : c.distinct > 1 ? 5 : -30) + (/lga|district/i.test(c.name) ? 6 : 0);
  return { measure: null, how: "count", by: s.sort((a, b) => score(b) - score(a))[0]?.name ?? null };
}
/** A question picked from lists -> SQL. Only columns that describe() found, and only these ways of adding up, so nothing typed gets into the SQL. */
export function questionSql(d, { measure, how, by, limit = 30 }, from, dialect = "duckdb") {
  const col = (x, ok) => { const c = d.columns.find((c) => c.name === x); if (!c || !ok.includes(c.kind)) throw new Error("Pick a column from the list."); return c; };
  const ch = dialect === "clickhouse", q = (s) => ch ? `\`${s.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\`` : id(s);
  if (!["count", "sum", "avg"].includes(how)) throw new Error("Pick how to add up.");
  const value = how === "count" ? "count(*)" : `${how}(${q(col(measure, ["measure"]).name)})`;
  if (!by) return `SELECT ${value} AS value FROM ${from}`;
  const c = col(by, ["place", "date", "group", "yesno"]), x = q(c.name);
  const day = ch ? { ms: `toDate(fromUnixTimestamp64Milli(toInt64(${x})))`, s: `toDate(fromUnixTimestamp(toInt64(${x})))`, text: `toDate32OrNull(left(${x}, 10))` } : { ms: `epoch_ms(${x})::DATE`, s: `to_timestamp(${x})::DATE`, text: `try_cast(left(${x}, 10) AS DATE)` };
  const key = c.kind === "date" ? (day[c.unit] ?? (ch ? `toDate32(${x})` : `${x}::DATE`)) : x;
  return `SELECT ${ch ? `toString(${key})` : `(${key})::VARCHAR`} AS label, ${value} AS value FROM ${from} GROUP BY 1 ORDER BY ${c.kind === "date" ? "1" : `2 DESC${ch ? "" : " NULLS LAST"}`} LIMIT ${c.kind === "date" ? 400 : Math.min(Number(limit) || 30, 200)}`;
}
export const questionWords = (q) => `${q.how === "count" ? "Rows" : q.how === "sum" ? `Total ${q.measure}` : `Average ${q.measure}`}${q.by ? ` by ${q.by}` : ""}`;
