// What each role may do and see. The source is platform/access/policy.yaml; this reads what the access owner's compiler makes of it for
// "share": the applied file compiled/share-rights.json, or, until somebody has run ./access apply, the same compiler's answer in memory.
// Nothing is decided here. Rights that can't be read mean nobody gets in.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { POLICY_FILE, ROOT, loadPolicy, resolve, roleRules } from "../../platform/access/lib/policy.mjs";
import { compileShare } from "../../platform/access/lib/tool-share.mjs";
import { SETTINGS } from "./config.mjs";

// The compiled file has one "export" for all files but Superset's, so each file asks its own action in the policy as well.
const FILE_ACTIONS = { pdf: "export_pdf", docx: "export_word", pptx: "export_powerpoint", xlsx: "export_excel", csv: "export_csv", superset: "export_superset", phone: "export_phone", message: "export_message", checklist: "export_checklist" };

/** What somebody may set up without seeing figures. The access owner decides; without their part, or without this action in the policy, nobody may. */
const asked = await import("../../platform/access/lib/setup.mjs").catch(() => null);
export const setupRights = (w) => { try { const r = asked?.setupRights(P ?? current(), w); return r?.ok === true && Array.isArray(r.sendTo) && Array.isArray(r.campaigns) ? { sendTo: r.sendTo.filter((x) => x.role !== "partner"), campaigns: r.campaigns } : null; } catch (e) { if (e instanceof PolicyDown) throw e; return null; } };

export class PolicyDown extends Error {}
const APPLIED = join(ROOT, "compiled/share-rights.json");
let files = { policy: POLICY_FILE, applied: APPLIED }, P, rights, stamp, cache = new Map();
const when = (f) => { try { return statSync(f).mtimeMs; } catch { return 0; } };
/** Reads the policy and the rights again if either changed. Called at every request and every run. */
export function current() {
  const now = `${when(files.policy)} ${when(files.applied)}`;
  if (P && now === stamp) return P;
  P = null; cache = new Map();
  try {
    const p = loadPolicy(files.policy);
    rights = when(files.applied) ? JSON.parse(readFileSync(files.applied, "utf8")) : compileShare(p);
    P = p; stamp = now;
  } catch (e) { throw new PolicyDown(`The access policy can't be used, so nobody has access. ${(e.problems ?? [e.message]).slice(0, 2).join("; ")}`); }
  return P;
}
/** For tests: other files. */
export const useFiles = (f = {}) => { files = { policy: POLICY_FILE, applied: APPLIED, ...f }; P = null; };
export const rightsFrom = () => when(files.applied) ? "platform/access/compiled/share-rights.json" : "platform/access/policy.yaml, compiled in memory (nobody has run ./access apply for this service)";

/** The simulated people follow the rules of the tenant whose data this is. */
export const DEMO = "demo";
const policyTenant = (tenant = DEMO) => tenant !== DEMO ? tenant : Object.entries((P ?? current()).data.tenants).find(([, t]) => t.rows === SETTINGS.dataTenant)?.[0];
/** One role's compiled rights with its words from the policy, or null: no such role here, so no access. */
export function rulesOf(role, tenant = DEMO) {
  const p = P ?? current(), key = `${tenant} ${role}`, code = policyTenant(tenant), own = (o, k) => o && Object.hasOwn(o, k) ? o[k] : undefined;
  if (!cache.has(key)) {
    const c = own(own(rights, code)?.roles, role), w = c && own(p.data.roles, role) && own(p.data.tenants, code) && roleRules(p, code, role);
    const how = (listed, never, totals = []) => Object.fromEntries(Object.keys(listed).map((k) => [k, never.includes(k) ? "never" : totals.includes(k) ? "area_totals" : "shown"]));
    cache.set(key, w ? { label: w.label, plain: w.plain, lowest: w.lowest, version: w.version, sql: w.actions.see_sql?.ok === true, can: new Set(c.can), files: new Set(Object.keys(FILE_ACTIONS).filter((f) => c.can.includes("export") && w.actions[FILE_ACTIONS[f]]?.ok === true)), covers: c.covers, measures: how(w.measures, c.hide.measures, c.hide.areaTotalsOnly), splits: how(w.splits, c.hide.splits) } : null);
  }
  return cache.get(key);
}
/** partnerSmallestCount, supervisorArea, accessEndsWithCampaign and the like, as compiled for this tenant. */
export const setting = (name, tenant = DEMO) => { P ?? current(); return rights[policyTenant(tenant)].settings[name]; };
/** Roles that work with reports. The access administrator sees no numbers, so has nothing to do here. */
export const roleKeys = () => { P ?? current(); return Object.keys(rights[policyTenant()]?.roles ?? {}); };
export const resolveClaims = (claims, now) => resolve(P ?? current(), claims, { now });
