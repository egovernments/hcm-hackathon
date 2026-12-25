// The one place that says which file a person may have. platform/access decides; this turns its answer into "this file as it is", "a filtered copy" or "no".
//
// A Parquet file can't hide rows from its reader, so a link is only ever given to a file in which the person may see every row and every column.
import { createHash } from "node:crypto";
import { canDo, roleRules, tableColumns } from "../../access/lib/policy.mjs";
import { rowsSql } from "../../access/lib/compile.mjs";
import { policy, Refused } from "./signin.mjs";

/** The columns a file in a state's folder may hold: those that at least one role which may download it gets. Everything else stays out of the file itself. */
export function fileColumns(P, rows, table, all) {
  const ok = new Set();
  for (const [tenant, t] of Object.entries(P.data.tenants)) if (t.rows === rows) for (const role of Object.keys(P.data.roles)) if (roleRules(P, tenant, role).actions.download_dataset?.ok) (tableColumns(P, tenant, role, table, all) ?? []).forEach((c) => ok.add(c));
  return all.filter((c) => ok.has(c));
}
/** Part of each file's name, so a file with other columns has another address and a link to the old one finds nothing. */
export const columnsMark = (columns) => createHash("sha256").update(JSON.stringify(columns)).digest("hex").slice(0, 12);
/** Tables whose stored files no longer match the policy: `more` = they hold a column they may not (never serve), otherwise they lack one. */
export function outOfDate(P, manifest) {
  const nobody = new Set(P.data.columns.nobody), out = [];
  for (const t of manifest.tables) {
    const all = t.columns.map((c) => c.name), want = fileColumns(P, manifest.rows, t.name, all), has = t.file_columns ?? all;
    const more = has.some((c) => !want.includes(c)) || all.some((c) => nobody.has(c));
    if (more || want.length !== has.length) out.push({ table: t.name, more });
  }
  return out;
}

/** -> { files: [manifest files], columns, copy: null | { where, why } } */
export function datasetFor(who, manifest, table, { campaign, cycle, P = policy() } = {}) {
  const may = canDo(P, who, "download_dataset");
  if (!may.ok) throw new Refused(403, may.text, "ACTION");
  const t = manifest.tables.find((x) => x.name === table), all = t?.columns.map((c) => c.name);
  const columns = t && tableColumns(P, who.tenant, who.role, table, all);
  // The same answer for "no such table" and "not for you", so names can't be probed.
  if (!columns?.length) throw new Refused(404, "There is no such dataset for you.", "TABLE");
  const where = rowsSql(P, who, all, "duckdb");
  if (!where) throw new Refused(404, "This dataset can't be limited to your places, so it isn't offered to you.", "ROWS");
  if (outOfDate(P, manifest).some((x) => x.table === table && x.more)) throw new Refused(503, "The access policy has changed, so this dataset is being made again. Try again in a minute.", "REMAKING");
  const files = t.files.filter((f) => f.tenant === who.rows && who.campaigns.includes(f.campaign_name) && (who.places === "all" || who.places.some((p) => p.state === f.state))
    && (!campaign || f.campaign === campaign) && (!cycle || f.cycle === cycle));
  if (!files.length) throw new Refused(404, "There is nothing in this dataset for your places.", "EMPTY");
  const hidden = (t.file_columns ?? all).filter((c) => !columns.includes(c)), narrower = who.places !== "all" && who.places.some((p) => Object.keys(p).length > 1);
  const why = [narrower && "your places are smaller than a state", hidden.length && `${hidden.join(", ")} left out`].filter(Boolean).join("; ");
  return { table: t, files, columns: columns.filter((c) => !t.file_columns || t.file_columns.includes(c)), copy: why ? { where, why } : null };
}
export const copyKey = (who, d, f) => `${who.rows}/copies/${createHash("sha256").update(JSON.stringify([f.sha256, d.columns, d.copy.where])).digest("hex").slice(0, 32)}/${d.table.name}.parquet`;

/** Made documents: the policy's folders, filled in with the person's places. A file sits in the folder of exactly the places it covers. */
export function reportFor(who, key, action, P = policy()) {
  const parts = String(key).split("/"), no = () => { throw new Refused(404, "There is no such document for you.", "REPORT"); };
  if (parts.some((x) => !/^[\p{L}\p{N}][\p{L}\p{N} ._()&,'’-]*$/u.test(x))) no();
  // "{rows}/internal/{state}/{lga}/" against ng.state/internal/Zemebodor/Belepim/file.pdf
  const match = (folder) => { const f = folder.split("/").filter(Boolean); if (f.length !== parts.length - 1) return null; const at = {}; return f.every((x, i) => /^\{.*\}$/.test(x) ? (at[x.slice(1, -1)] = parts[i]) : x === parts[i]) ? at : null; };
  const hit = Object.entries(P.data.files.reports.folders).map(([f, rule]) => ({ rule, at: match(f) })).find((x) => x.at);
  if (!hit || hit.at.rows !== who.rows || hit.rule.version !== who.version) no();
  const may = canDo(P, who, action === "upload" ? "save" : hit.rule.action);
  if (!may.ok) throw new Refused(403, may.text, "ACTION");
  // Every place the person is limited to must be named by the folder. A folder wider than their place would hold more than they may see.
  if (who.places !== "all" && !who.places.some((p) => Object.entries(p).every(([l, v]) => hit.at[l] === v))) no();
  return { key: parts.join("/"), name: parts.at(-1) };
}
