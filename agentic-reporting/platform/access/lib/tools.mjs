// Every tool the policy is compiled into. A tool that can't be reached is listed as such, never skipped in silence.
import { clickhouseTool } from "./tool-clickhouse.mjs";
import { keycloakTool } from "./tool-keycloak.mjs";
import { lenspackTool } from "./tool-lenspack.mjs";
import { shareTool } from "./tool-share.mjs";
import { storageTool } from "./tool-storage.mjs";
import { supersetTool } from "./tool-superset.mjs";
import { openData } from "./duck-source.mjs"; // what Superset reads
import * as target from "./targets.mjs";
export const TOOLS = { keycloak: "Keycloak", clickhouse: "ClickHouse", superset: "Superset", lenspack: "lenspack", storage: "SeaweedFS", share: "Share service" };
export const NAMES = Object.keys(TOOLS);
export async function openTool(P, key, o = {}) {
  if (key === "keycloak") return keycloakTool(P);
  if (key === "lenspack") return lenspackTool(P);
  if (key === "storage") return storageTool(P);
  if (key === "share") return shareTool(P);
  if (key === "clickhouse") { const t = target.warehouse(); if (!t) throw new Error("the warehouse's address or administrator password isn't there"); return clickhouseTool(P, t); }
  const t = target.superset(); if (!t) throw new Error("Superset's administrator password isn't there");
  const w = target.warehouse(), d = await openData();
  try {
    const ch = w ? await clickhouseTool(P, w).catch(() => null) : null;
    const tool = await supersetTool(P, { ...t, clickhouse: ch, tables: Object.fromEntries(Object.entries(d.columns).map(([k, v]) => [k, v.map((x) => x.name)])), partnerAll: d.all, ...o });
    return tool;
  } finally { d.close(); }
}
/** Plans for every tool: { key, tool, changes, notes } or { key, tool, down }. */
export async function planAll(P, people, keys = NAMES, o = {}) {
  return Promise.all(keys.map(async (key) => {
    try { const tool = await openTool(P, key, o); return { key, handle: tool, ...await tool.plan(people) }; } catch (e) { return { key, tool: TOOLS[key], down: e.cause?.code ?? e.message.slice(0, 200), changes: [], notes: [], total: 0 }; }
  }));
}
/** Where a tool is kept shut for a role although the policy would open it: the stricter answer counts, so it must refuse, and any answer is wrong. */
export const SHUT = { superset: { partner: "Partners stay closed in the running Superset until somebody decides to open it" } };
/** What a tool can't enforce, and what follows from it. Shown by plan, the console and MAP.md. */
export const LIMITS = {
  keycloak: [["It knows roles and places, not what a role may see", "Each tool gets the rest compiled from the policy"], ["A changed role reaches a tool only with the next token", "Up to 10 minutes; a signed link up to 15"]],
  clickhouse: [["It can't blank a count under 10 by itself", "Partners get one table with small counts already left out, and no other table"], ["It shows how many rows a whole table has, in its own lists", "Someone with SQL can learn the size of a table across tenants, but no rows"], ["Its row rules name fixed places", "A new person or place needs ./access apply before they see rows. Until then they see none"]],
  superset: [["It can't hide a column by role", "Each version (national, internal, partner) has its own datasets, and the hidden columns are not in their SQL"], ["It can't blank a count under 10", "Partners get the ready-made totals only"], ["SQL Lab ignores the row rules in the default settings", "Nobody gets SQL Lab. SQL is written in ClickHouse, on 8525"], ["An administrator can change its rules", "./access check finds it. Superset administrators must be few"]],
  lenspack: [["It can't blank a count under 10, or limit a measure to area totals", "Partners get a second small pack on the ready-made totals"], ["It can't tell a facility's position from a home's", "National gets no maps from it directly"], ["It has no dates in its rules", "The gateway leaves out ended campaigns. It must resolve each request again"], ["One place per person", "The gateway refuses someone with two"]],
  storage: [["Its keys belong to services, not people", "The file service checks the policy before it signs. A stolen service key opens the whole bucket"], ["A signed link works for whoever holds it", "It ends after 15 minutes at most, and opens one file"], ["A whole Parquet file can't leave out rows or columns", "Someone with a smaller place, or a hidden column, gets a filtered copy made for them"]],
  share: [["Beside the Keycloak sign-in, it still takes a demo role without a sign-in", "That opens only the demo people's own space, never a signed-in person's reports"], ["Email and message copies can't be taken back", "Partners only ever get the partner version"]],
};
