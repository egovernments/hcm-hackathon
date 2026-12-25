import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
export const app = new URL("../..", import.meta.url).pathname;
const require = createRequire(app + "../lenspack/packages/hosts/serve/package.json");
export async function open(file, options) {
  const { DuckDBInstance } = await import(require.resolve("@duckdb/node-api")); // only here, so that the questions below need no lenspack
  const inst = await DuckDBInstance.create(file, options), c = await inst.connect();
  const plain = (v) => (typeof v === "bigint" ? Number(v) : v);
  return {
    run: (q) => c.run(q),
    rows: async (q) => (await c.runAndReadAll(q)).getRowObjects().map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]))),
    script: async (path, log) => {
      for (const s of readFileSync(app + path, "utf8").split(/;\s*\n/)) if (s.replace(/--.*$/gm, "").trim()) {
        const t = Date.now(); if (process.env.TRACE) console.log("  > " + s.trim().slice(0, 70).replace(/\n/g, " "));
        try { await c.run(s); } catch (e) { throw new Error(`${path}: ${e.message}\n${s.trim().slice(0, 400)}`, { cause: e }); }
        if (log && Date.now() - t > (process.env.TRACE ? 0 : 1500)) console.log(`  ${Date.now() - t} ms  ${s.trim().split("\n").find((l) => !l.startsWith("--")).slice(0, 80)}`);
      }
    },
    close: () => { c.closeSync(); inst.closeSync(); },
  };
}

/** What the procedure checks read: every visit record but the duplicates, by the phone's clock and position. */
export const procedureRows = (db) => db.rows("SELECT id, distributor, cycleid, campaignid, dayid, clientcreatedtime AS t, CASE WHEN NOT missing_gps THEN latitude END AS lat, CASE WHEN NOT missing_gps THEN longitude END AS lon, locationaccuracy::DOUBLE AS accuracy, addressid AS household FROM fact_task WHERE NOT duplicate ORDER BY t, id");
export const procedureSettings = async (db) => ({
  limits: Object.fromEntries((await db.rows("SELECT key, value FROM procedure_setting")).map((r) => [r.key, r.value])),
  radii: await db.rows("SELECT * FROM procedure_radius ORDER BY metres"), hours: await db.rows("SELECT * FROM procedure_hours") });
