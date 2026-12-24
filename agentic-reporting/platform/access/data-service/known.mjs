// The words the log of questions may write: the catalogue's names, and the values that are really in the data.
// A typed word that isn't among them never gets into the log, whatever the question's answer was.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { all } from "../lib/source.mjs";
import { knownNames } from "./asked.mjs";
const MOST = 1000; // a split with more different values than this is nearly one per record: none of them is written
const sqlOf = (d, e) => (typeof (e?.sql ?? e?.field) === "undefined" ? null : e.field ? `"${e.field}"` : typeof e.sql === "string" ? e.sql : e.sql.clickhouse ?? null);
/** Every place a split's values come from: its own entity and those under `also`. */
const sources = (pack, d) => [[d.entity, d], ...Object.entries(d.also ?? {})].map(([entity, e]) => ({ table: pack.entities?.[entity]?.source, sql: sqlOf(d, e) })).filter((x) => x.table && x.sql);
/** Split -> Set of its values, as text. `ask` runs one statement. A split that can't be read has no known values, so nothing of it is written. */
export async function knownValues(pack, closed, ask, say = () => {}) {
  const shut = new Set(closed), todo = (pack.dimensions ?? []).filter((d) => !shut.has(d.key)), values = new Map(), missing = [];
  const next = async () => {
    for (let d; (d = todo.shift());) {
      const all = new Set(); let ok = true;
      for (const { table, sql } of sources(pack, d)) {
        try { for (const r of await ask(`SELECT DISTINCT toString(${sql}) AS known_value FROM "${table}" LIMIT ${MOST + 1}`)) if (r.known_value !== null && r.known_value !== "") all.add(r.known_value); } catch { ok = false; }
      }
      if (!ok) missing.push(d.key);
      values.set(d.key, all.size > MOST ? new Set() : all);
    }
  };
  await Promise.all([1, 2, 3, 4].map(next)); if (missing.length) say(missing);
  return values;
}
/** All that the log may write for one loading of the data. `file`: the catalogue. It is missing when there is no log: then the data isn't asked. */
export async function knownOf(set, levels, closed, file, log) {
  const values = file ? await knownValues(parse(readFileSync(file, "utf8")), closed, all, (splits) => log({ what: "values not known to the log of questions", splits })) : new Map();
  return knownNames(set.packs, set.places, levels, closed, values);
}
