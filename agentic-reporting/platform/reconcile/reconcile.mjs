#!/usr/bin/env node
// One command that asks whether every place shows the same figures.   ./reconcile [--only service,copies,page,files,writer,engine] [--scopes smc,nets] [--json FILE] [--all]
// The data service (8535) gives the answer. Held against it: the file behind it, ClickHouse, Superset's formulas on Superset's file, the finished report page,
// PDF, Word and Excel, the report writer, and the engine's replay. Any difference is red, and the command ends with 1. It reads only and changes nothing.
import { writeFileSync } from "node:fs";
import { compare } from "./lib/compare.mjs";
import { readKnown, sift } from "./lib/known.mjs";
import { SCOPES, measures as listed } from "./lib/list.mjs";
import { catalogueNames, differ, supersetNames } from "./lib/names.mjs";
import { readPack } from "./lib/pack.mjs";
import { FILES, apart, clickhouse, contents, copyFigures, duckdb, supersetFigures } from "./places/copies.mjs";
import { engine } from "./places/engine.mjs";
import { files } from "./places/files.mjs";
import { page } from "./places/page.mjs";
import { about, service } from "./places/service.mjs";
import { writer } from "./places/writer.mjs";

if (process.argv.includes("--small")) { await import("./small.mjs"); process.exit(0); }
const opt = (k) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? undefined : process.argv[i + 1]; };
const only = opt("only")?.split(","), wants = (k) => !only || only.includes(k), scopes = SCOPES.filter((s) => !opt("scopes") || opt("scopes").split(",").includes(s.id));
const pack = readPack(), keys = listed(pack), places = [], names = [], times = [], bare = [], notYet = [], problems = [], versions = [], red = (t) => `\x1b[31m${t}\x1b[0m`, paint = process.stdout.isTTY ? red : (t) => t;
const started = Date.now(), say = (t) => console.error(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s  ${t}`);

/** A place that can't be read is itself a red result: nobody may take silence for agreement. */
async function place(name, read) {
  say(name);
  try { const r = await read(); for (const [n, figures] of Object.entries(r.out ?? { [name]: r.figures })) places.push({ name: n, figures, skipped: r.skipped }); problems.push(...(r.problems ?? []).map((p) => `${name}: ${p}`)); names.push(...(r.names ?? [])); times.push(...(r.times ?? [])); bare.push(...(r.bare ?? []).map((t) => `${name}: "${t}"`)); if (r.failed?.size) problems.push(`${name}: can't work out ${[...r.failed].map(([k, e]) => `${k} (${e})`).join("; ")}`); return r; }
  catch (e) { problems.push(`${name}: could not be read (${e.message.slice(0, 200)})`); }
}

say(`${keys.length} measures, ${scopes.length} choices of place and time`);
const about8535 = await about(), answers = await service(scopes, keys);
if (wants("copies")) {
  const held = new Map(), opened = [];
  for (const [name, open, read] of [["Data file", () => duckdb(FILES.app), copyFigures], ["ClickHouse", () => clickhouse(), copyFigures], ["Superset", () => duckdb(FILES.superset), supersetFigures]])
    await place(name, async () => { const db = await open(); if (!db) throw new Error("the database is empty or missing"); opened.push(db); held.set(name, await contents(db)); return read(db, pack, scopes, ...(read === copyFigures ? [keys] : [])); });
  for (const [name, open] of [["Chat", () => FILES.chat ? duckdb(FILES.chat) : "RECONCILE_CHAT_FILE isn't set"], ["ClickHouse, reporting", () => clickhouse("reporting")]]) { // only what is in them: their figures come through the chat and the data service
    say(name); try { const db = await open(); if (!db || typeof db === "string") { notYet.push(`${name}: ${db ? `not checked, ${db}` : "not there yet"}`); continue; } opened.push(db); held.set(name, await contents(db)); } catch (e) { problems.push(`${name}: its copy of the data could not be read (${e.message.slice(0, 120)})`); } }
  for (const n of ["ClickHouse", "Superset", "Chat", "ClickHouse, reporting"]) if (held.has(n) && held.has("Data file")) { const d = apart(held.get("Data file"), held.get(n)); versions.push({ place: n, tables: held.get(n).size, different: d }); }
  opened.forEach((d) => d.close());
}
if (wants("page")) await place("Report page", () => page(scopes));
if (wants("files")) await place("Files", () => files(scopes, keys, answers.figures));
if (wants("writer")) await place("Writer", () => writer(scopes, pack));
if (wants("engine")) await place("Engine", () => engine());

names.push({ name: "Pack", names: new Map(pack.measures.map((m) => [m.key, m.label])) }); try { names.push({ name: "Superset", names: await supersetNames() }); } catch (e) { problems.push(`Superset: names could not be read (${e.message.slice(0, 120)})`); }
const known = readKnown(), named = sift(differ(catalogueNames(), names.map((p) => ({ ...p, names: new Map([...p.names].filter(([k]) => keys.includes(k))) }))), "name", known), naming = named.open, late = times.filter((t) => t.says !== t.right);
const result = compare(answers.figures, places, (m) => pack.measure[m]?.format === "percent"), found = sift(result.differences, "figure", known), n = Object.values(result.tally).reduce((a, t) => a + t.compared, 0);
console.log(`Data service: rules ${about8535.rules}, data ${about8535.version}, loaded ${about8535.loaded}. ${answers.figures.size} answers, ${answers.refused.size} refused.`);
console.log(`\n${"Place".padEnd(14)}${"Compared".padStart(10)}${"Different".padStart(11)}${"Not comparable".padStart(16)}`);
for (const [k, t] of Object.entries(result.tally)) console.log(`${k.padEnd(14)}${String(t.compared).padStart(10)}${String(t.different).padStart(11)}${String(t.skipped).padStart(16)}`);
if (versions.length) console.log(`\nCopies of the data, against the file behind the data service:`);
for (const v of versions) console.log(v.different.length ? paint(`  ${v.place}: DIFFERENT DATA in ${v.different.length} of ${v.tables} tables: ${v.different.slice(0, 6).join("; ")}`) : `  ${v.place}: the same data in ${v.tables} tables`);
result.differences = found.open; const accepted = [...found.accepted, ...named.accepted];
for (const n of notYet) console.log(`  ${n}`);
const most = process.argv.includes("--all") ? Infinity : 25;
const groups = Map.groupBy(result.differences, (d) => `${d.place}|${d.figure.split("|")[1]}|${d.what}`);
if (groups.size) console.log(`\n${result.differences.length} differences, by place and measure:`);
for (const [, l] of [...groups].slice(0, most)) console.log(paint(`  ${l[0].place}, ${l[0].figure.split("|")[1]}: ${l[0].what}, ${l.length} times. For example ${l[0].figure.split("|")[0]}: ${l[0].place} says ${l[0].says}, the data service ${l[0].service}`));
if (groups.size > most) console.log(`  and ${groups.size - most} more kinds (--all shows them)`);
if (result.rounding.length) { console.log(`\n${result.rounding.length} figures are rounded differently from place to place:`); for (const r of result.rounding.slice(0, most === Infinity ? undefined : 6)) console.log(paint(`  ${r.figure.replace("|", ", ")}: ${Object.entries(r.printed).map(([p, t]) => `${p} ${t}`).join(", ")}`)); }
if (late.length) { console.log(`\n${late.length} of ${times.length} name another time for the last data:`); for (const t of late) console.log(paint(`  ${t.place}, ${t.scope}: "${t.says}" instead of "${t.right}"`)); }
if (naming.length || bare.length) { console.log(`\n${naming.length} names differ from the catalogue's:`); for (const [p, l] of Map.groupBy(naming, (x) => x.place)) console.log(paint(`  ${p}, ${l.length}: ${l.slice(0, most === Infinity ? undefined : 4).map((x) => `${x.measure} "${x.says}" instead of "${x.name}"`).join("; ")}`)); if (bare.length) console.log(paint(`  "Coverage" alone: ${bare.join(", ")}`)); }
if (problems.length) { console.log("\nNot checked as planned:"); for (const p of problems) console.log(paint(`  ${p}`)); }
if (accepted.length) { console.log(`\n${accepted.length} differences known and accepted for now (known.json):`); for (const [k, l] of Map.groupBy(accepted, (x) => `${x.place}, ${x.figure ? "figures" : "names"}`)) console.log(`  ${k}: ${l.length}, such as ${l[0].figure ?? `${l[0].measure} "${l[0].says}"`}`); }
const bad = result.differences.length + result.rounding.length + problems.length + naming.length + bare.length + late.length + versions.filter((v) => v.different.length).length;
console.log(`\n${n} figures compared in ${places.length} places in ${((Date.now() - started) / 1000).toFixed(0)} s. ${result.differences.length} different, ${result.rounding.length} rounded differently, ${naming.length + bare.length} names, ${late.length} data times, ${problems.length} problems.`);
if (opt("json")) writeFileSync(opt("json"), JSON.stringify({ about: about8535, ...result, versions, naming, bare, times, accepted, problems, refused: Object.fromEntries(answers.refused) }, null, 1));
process.exit(bad ? 1 : 0);
