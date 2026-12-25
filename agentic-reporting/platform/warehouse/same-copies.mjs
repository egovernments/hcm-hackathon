// Do both ClickHouse databases hold the data of this file? `campaign` is for people and Superset, `reporting` for the reports.   node same-copies.mjs FILE.duckdb
// Reads only. Any difference is named, and the command ends with 1. The comparison itself is reconcile's.
import { apart, clickhouse, contents, duckdb } from "../reconcile/places/copies.mjs";

const file = process.argv[2]; if (!file) { console.error("node same-copies.mjs FILE.duckdb"); process.exit(2); }
const source = await duckdb(file), want = await contents(source); source.close(); let bad = want.size ? 0 : 1; if (bad) console.log("There is no campaign data in the file");
for (const [name, of] of [["campaign", "people and Superset"], ["reporting", "the reports"]]) {
  const db = await clickhouse(name), wrong = db ? apart(want, await contents(db)) : ["it isn't there"]; if (wrong.length) bad = 1;
  console.log(wrong.length ? `${name} (${of}): NOT THE DATA OF THE FILE: ${wrong.slice(0, 6).join("; ")}${wrong.length > 6 ? ` and ${wrong.length - 6} more` : ""}` : `${name} (${of}): the same data in ${want.size} tables`);
}
process.exit(bad);
