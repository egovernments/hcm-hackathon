import { DuckDBInstance } from "@duckdb/node-api";
import { env } from "./s3.mjs";
const plain = (v) => typeof v === "bigint" ? (v <= Number.MAX_SAFE_INTEGER && v >= -Number.MAX_SAFE_INTEGER ? Number(v) : String(v)) : v === null || typeof v !== "object" ? v : v.toString();
export const lit = (s) => `'${String(s).replaceAll("'", "''")}'`;
export const id = (s) => `"${String(s).replaceAll('"', '""')}"`;
/** A DuckDB of our own. `s3` adds read and write to SeaweedFS with the files service's key. */
export async function open(file = ":memory:", { s3 = false, memory = "1GB", threads = 4, readOnly = false, temp } = {}) {
  const inst = await DuckDBInstance.create(file, { memory_limit: memory, threads: String(threads), ...(readOnly ? { access_mode: "READ_ONLY" } : {}), ...(temp ? { temp_directory: temp } : {}) }), c = await inst.connect();
  await c.run("SET TimeZone = 'UTC'");
  if (s3) {
    const u = new URL(env.S3_ENDPOINT);
    await c.run("INSTALL httpfs; LOAD httpfs");
    await c.run(`CREATE SECRET sw (TYPE s3, KEY_ID ${lit(env.S3_FILES_KEY)}, SECRET ${lit(env.S3_FILES_SECRET)}, ENDPOINT ${lit(u.host)}, URL_STYLE 'path', USE_SSL ${u.protocol === "https:"}, REGION 'us-east-1')`);
  }
  return { c, run: (q) => c.run(q), interrupt: () => c.interrupt(),
    rows: async (q) => { const r = await c.runAndReadAll(q), names = r.columnNames(); return r.getRows().map((x) => Object.fromEntries(x.map((v, i) => [names[i], plain(v)]))); },
    close: () => { c.closeSync(); inst.closeSync(); } };
}
