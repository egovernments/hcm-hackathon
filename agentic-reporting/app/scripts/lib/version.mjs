// The version of the made-up data, and a guard that areas stay as they are when something is added.
// fingerprints.json holds one hash per campaign and LGA, over the raw records only (not the reporting tables made from them).
// A build that changes an area fails and names it. If the change is meant: raise VERSION and run build-data.mjs --accept.
//
// To add something without moving the rest: draw from a random stream of its own, keyed by place (r(key, 'new reason') in SQL,
// rng(seed of its own) in JS). Never add a draw in the middle of an existing stream.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { app } from "./db.mjs";

export const VERSION = "demo-1";
const file = app + "scripts/lib/fingerprints.json";
const parts = {
  records: "SELECT p.lga, t.id || '|' || t.status || '|' || t.clientcreatedtime || '|' || coalesce(t.createdtime, 0) || '|' || coalesce(t.latitude::VARCHAR, '') || '|' || coalesce(t.longitude::VARCHAR, '') AS x FROM project_task t JOIN fact_task f ON f.id = t.id JOIN place p ON p.code = f.localitycode",
  targets: "SELECT p.lga, m.localitycode || '|' || m.cycleid || '|' || coalesce(m.target, -1) AS x FROM microplan_target m JOIN place p ON p.code = m.localitycode",
  syncs: "SELECT p.lga, s.id || '|' || s.synced || '|' || coalesce(s.syncedat, 0) || '|' || coalesce(s.firstsyncedat, 0) AS x FROM distributor_sync s JOIN distributor d ON d.id = s.distributor JOIN place p ON p.code = d.localitycode",
  stock: "SELECT coalesce(lga, 'above LGA') AS lga, id || '|' || closing || '|' || used AS x FROM fact_stock_day",
};
export async function fingerprints(db) {
  const out = {};
  for (const [part, sql] of Object.entries(parts)) for (const r of await db.rows(`SELECT lga, md5(string_agg(x, ';' ORDER BY x)) AS h FROM (${sql}) GROUP BY 1 ORDER BY 1`)) (out[r.lga] ??= {})[part] = r.h;
  return out;
}
export async function compare(db, accept) {
  const now = await fingerprints(db), before = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  const moved = before ? [...new Set([...Object.keys(now), ...Object.keys(before.areas)])].filter((k) => JSON.stringify(now[k]) !== JSON.stringify(before.areas[k])) : [];
  if (!before || accept) writeFileSync(file, JSON.stringify({ version: VERSION, areas: now }, null, 1) + "\n");
  if (!moved.length) console.log(`ok   same data as version ${before?.version ?? VERSION}, in all ${Object.keys(now).length} areas`);
  else console.log(`${accept ? "ok  " : "FAIL"} data changed in: ${moved.join(", ")}`);
  return accept || !moved.length;
}
