// The definitions (pack file) as one person may read them: only measures and splits their role may use, and no word about the rest.
import { stringify } from "yaml";
import { canDo, tableColumns } from "../lib/policy.mjs";
/** null: this person may not read definitions. `pack` is the parsed pack, `columns` the tables' columns, `rules` the compiled rule of the role. */
export function definitions(P, w, pack, columns, hide) {
  if (w.version !== "internal" || !canDo(P, w, "export_superset").ok) return null;
  const has = (t) => (columns[t] ?? []).map((c) => c.name), gone = Object.fromEntries(Object.values(pack.entities).map((e) => { const open = tableColumns(P, w.tenant, w.role, e.source, has(e.source)) ?? []; return [e.source, new Set(has(e.source).filter((c) => !open.includes(c)))]; }));
  // A column hidden wherever it occurs is a secret word; one that is open somewhere else is not.
  const open = new Set(Object.entries(gone).flatMap(([t, g]) => has(t).filter((c) => !g.has(c)))), stored = new Set(Object.keys(columns).flatMap(has)),
    // A personal column that isn't stored at all is still a secret word: the definitions may name it.
    secret = new Set([...hide, ...Object.values(gone).flatMap((g) => [...g]).filter((c) => !open.has(c)), ...P.data.columns.nobody.filter((c) => !stored.has(c))]);
  const words = (x) => new Set(String(typeof x === "string" ? x : JSON.stringify(x ?? "")).match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []), says = (x, set) => [...words(x)].some((y) => set.has(y));
  const table = (e) => gone[pack.entities[e]?.source] ?? new Set(["*"]), bad = (o, e) => says([o.field, o.sql, o.filter, o.per], table(e)) || says([o.sql, o.filter, o.per, o.label], secret), clean = (o) => { const { hint, synonyms, ...rest } = o; return { ...rest, ...(hint && !says(hint, secret) ? { hint } : {}), ...(synonyms && !says(synonyms, secret) ? { synonyms } : {}) }; };
  const closed = (e) => !(tableColumns(P, w.tenant, w.role, pack.entities[e]?.source, has(pack.entities[e]?.source))?.length);
  const entities = Object.fromEntries(Object.entries(pack.entities).filter(([k]) => !closed(k)).map(([k, e]) => { const { joins, geo, grain, time, ...rest } = e, ok = (joins ?? []).filter((j) => pack.entities[j.to] && !closed(j.to) && !says(j.on, new Set([...table(k), ...table(j.to)]))); return [k, { ...rest, ...(time && !says(time.field, table(k)) ? { time } : {}), ...(says(grain, secret) ? {} : { grain }), ...(geo && !says(geo, table(k)) ? { geo } : {}), ...(ok.length ? { joins: ok } : {}) }]; }));
  // The service works the visit's result out itself; for whoever builds from these definitions it is a column of the data, once the data has it.
  const own = (d) => (d.key === "visit_result" && has(pack.entities[d.entity]?.source).includes("visit_result") ? { ...d, sql: undefined, field: "visit_result" } : d);
  const dimensions = pack.dimensions.map(own).filter((d) => !hide.has(d.key) && entities[d.entity] && !bad(d, d.entity)).map((d) => { const also = Object.fromEntries(Object.entries(d.also ?? {}).filter(([e, x]) => entities[e] && !bad(x, e))); return clean({ ...d, ...(d.also ? { also } : {}) }); });
  let measures = pack.measures.filter((m) => !hide.has(m.key) && entities[m.entity] && !bad(m, m.entity)); const every = new Set(pack.measures.map((m) => m.key));
  for (let n = -1; n !== measures.length;) { n = measures.length; const left = new Set(measures.map((m) => m.key)); measures = measures.filter((m) => !m.derived || [...words(m.derived)].every((x) => !every.has(x) || left.has(x))); }
  measures = measures.map(clean);
  const dims = new Set(dimensions.map((d) => d.key)), hierarchies = Object.fromEntries(Object.entries(pack.hierarchies ?? {}).map(([k, l]) => [k, l.filter((x) => dims.has(x))]).filter(([k, l]) => l.length > 1 && !secret.has(k)));
  const out = { pack: pack.pack, version: pack.version, ...(says(pack.description, secret) ? {} : { description: pack.description }), instructions: String(pack.instructions ?? "").split("\n").filter((l) => !says(l, secret)).join("\n"), entities, dimensions, measures, ...(Object.keys(hierarchies).length ? { hierarchies } : {}) };
  const yaml = stringify(out, { lineWidth: 0 }), left = [...words(yaml)].filter((x) => secret.has(x)); // the last look: if a hidden name is still there, nothing is given
  if (left.length) throw new Error(`the definitions for ${w.role} would still name ${left.slice(0, 5).join(", ")}`);
  return { yaml, leftOut: pack.measures.length + pack.dimensions.length - measures.length - dimensions.length };
}
