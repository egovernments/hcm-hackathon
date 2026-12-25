// Reads policy.yaml and answers questions about it. Every other file asks this one; nothing else interprets the policy.
// Anything missing, unknown or unreadable means no access.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv from "ajv";
import { LineCounter, parseDocument } from "yaml";

export const ROOT = join(import.meta.dirname, "..");
export const POLICY_FILE = join(ROOT, "policy.yaml");
const PACK_KEYS = join(ROOT, "../../app/packs/campaign/visibility.json");
const ajv = new Ajv({ allErrors: true, strict: false });
const schema = JSON.parse(readFileSync(join(ROOT, "policy.schema.json"), "utf8"));
const validate = ajv.compile(schema);
/** The shape of policy.yaml that this library understands: `version` in the policy. Goes up only when an older library can't read the new shape. */
export const FORMAT = 1;
if (schema.properties.version.const !== FORMAT) throw new Error(`The access policy's library knows format ${FORMAT}, but policy.schema.json is for format ${schema.properties.version.const}. They must be published together.`);

export class PolicyError extends Error {
  constructor(problems) { super(`The access policy can't be used, so nobody gets access:\n- ${problems.join("\n- ")}`); this.problems = problems; }
}

/** The policy, checked. Throws PolicyError; callers must treat that as "no access for anyone". */
export function parsePolicy(text) {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines, uniqueKeys: true });
  if (doc.errors.length) throw new PolicyError(doc.errors.map((e) => e.message.split("\n")[0]));
  const data = doc.toJS();
  if (Number.isInteger(data?.version) && data.version !== FORMAT) throw new PolicyError([`it is written in format ${data.version}, and this program has the library for format ${FORMAT} in memory. Restart the program so that it loads the library again`]);
  if (!validate(data)) throw new PolicyError(validate.errors.map((e) => `${e.instancePath.slice(1).replaceAll("/", " > ") || "the file"} ${e.message}${e.params?.additionalProperty ? ` (${e.params.additionalProperty})` : ""}`));
  const problems = crossChecks(data);
  if (problems.length) throw new PolicyError(problems);
  const line = (path) => {
    for (let p = [...path]; p.length; p.pop()) {
      const parent = doc.getIn(p.slice(0, -1), true) ?? doc.contents;
      const pair = parent?.items?.find?.((i) => String(i.key?.value ?? i.value) === String(p.at(-1)));
      const at = pair?.key?.range ?? pair?.range;
      if (at) return lines.linePos(at[0]).line;
    }
    return 1;
  };
  return { data, line, text, id: createHash("sha256").update(text).digest("hex").slice(0, 12) };
}
export const loadPolicy = (file = POLICY_FILE) => {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw new PolicyError([`the file can't be read (${e.code})`]); }
  return parsePolicy(text);
};

/** All that a role without numbers may ever do. */
export const WITHOUT_NUMBERS = ["manage_people", "propose_access_change", "approve_access_change", "setup_without_figures"];
function crossChecks(p) {
  const out = [], role = (r, where) => { if (!Object.hasOwn(p.roles, r)) out.push(`${where} names the role "${r}", which is not defined`); };
  for (const [k, a] of Object.entries(p.actions)) {
    a.who.forEach((r) => role(r, `actions > ${k}`));
    for (const r of Object.keys(a.only ?? {})) if (!a.who.includes(r)) out.push(`actions > ${k} limits "${r}", who may not do it at all`);
  }
  // A role that sees no numbers can't be given an action that would show one, whatever somebody writes in the file.
  for (const [k, x] of Object.entries(p.actions)) for (const r of x.who) if (Object.hasOwn(p.roles, r)) {
    if (p.roles[r].version === "none" && !WITHOUT_NUMBERS.includes(k)) out.push(`actions > ${k} is open to "${r}", a role that sees no numbers`);
    if (p.roles[r].version !== "none" && k === "setup_without_figures") out.push(`actions > ${k} is open to "${r}", a role that sees numbers. It is only for a role that sees none`);
  }
  const groups = new Set([...Object.keys(p.measures), ...Object.keys(p.splits), ...Object.keys(p.columns)]);
  for (const [k, r] of Object.entries(p.roles)) for (const g of r.hidden) if (!groups.has(g)) out.push(`roles > ${k} hides "${g}", which is not a group`);
  for (const kind of ["measures", "splits"]) {
    const seen = new Map();
    for (const [g, x] of Object.entries(p[kind])) for (const k of x.keys) { if (seen.has(k)) out.push(`${kind} > ${k} is in both ${seen.get(k)} and ${g}`); seen.set(k, g); }
  }
  for (const [t, x] of Object.entries(p.tables)) for (const g of x.needs) if (!p.measures[g]) out.push(`tables > ${t} needs "${g}", which is not a measure group`);
  for (const [b, x] of Object.entries(p.files)) for (const [f, y] of Object.entries(x.folders)) if (!p.actions[y.action]) out.push(`files > ${b} > ${f} needs the action "${y.action}", which is not defined`);
  if (!Object.hasOwn(p.tenants, p.shared_rules_kept_by)) out.push(`shared_rules_kept_by names "${p.shared_rules_kept_by}", which is not a tenant`);
  const rows = Object.values(p.tenants).map((t) => t.rows);
  if (new Set(rows).size !== rows.length) out.push("two tenants point at the same rows");
  for (const [t, x] of Object.entries(p.tenants)) for (const [q, v] of Object.entries(x.differences)) {
    const shape = schema.properties.open_questions.properties[q]?.properties?.now;
    if (!shape || !ajv.validate(shape, v)) out.push(`tenants > ${t} > differences > ${q}: "${v}" is not a possible answer`);
  }
  return out;
}

/** Keys the pack has but the policy doesn't: hidden from everyone until someone puts them in a group. */
export function ungrouped(P, file = PACK_KEYS) {
  const v = JSON.parse(readFileSync(file, "utf8")), have = (kind) => new Set(Object.values(P.data[kind]).flatMap((g) => g.keys));
  const m = have("measures"), s = have("splits");
  return { measures: Object.keys(v.measures).filter((k) => !m.has(k)), splits: Object.keys(v.dimensions).filter((k) => !s.has(k)) };
}

/** An open question's answer for one tenant, and where it is written. */
export function setting(P, tenant, name) {
  const own = P.data.tenants[tenant]?.differences ?? {};
  return Object.hasOwn(own, name) ? { value: own[name], path: ["tenants", tenant, "differences", name] } : { value: P.data.open_questions[name].now, path: ["open_questions", name, "now"] };
}

const LEVELS = ["state", "lga", "ward", "facility", "community"];
const DEPTH = { all: 0, state: 1, lga: 2, ward: 3, facility: 4 };
const PLACE = /^[\p{L}\p{N}][\p{L}\p{N} .,'’()&_-]*$/u; // also keeps odd characters out of the SQL we write
const no = (code, text, path) => ({ ok: false, code, text, path });

/** What each role may do in a tenant, once the open questions are applied. Shared by people and by the compilers. */
export function roleRules(P, tenant, role) {
  const p = P.data, r = p.roles[role], set = (n) => setting(P, tenant, n);
  let covers = r.covers, coversPath = ["roles", role, "covers"], hidden = [...r.hidden];
  if (role === "supervisor") { covers = set("supervisor_covers").value; coversPath = set("supervisor_covers").path; }
  if (role === "supervisor" && covers === "lga") hidden = hidden.filter((h) => !["whole_lga_results", "whole_lga_gaps"].includes(h));
  if (role === "analyst" && set("analyst_sees_all_states").value) { covers = "all"; coversPath = set("analyst_sees_all_states").path; }
  if (role === "national" && set("national_sees_distributor_rows").value) hidden = hidden.filter((h) => h !== "distributors");
  const actions = Object.fromEntries(Object.entries(p.actions).map(([k, a]) => {
    let ok = a.who.includes(role), path = ["actions", k, "who"];
    if (k === "share_with_partners" && role === "district" && set("district_may_send_to_partners").value) { ok = true; path = set("district_may_send_to_partners").path; }
    return [k, { ok, path, only: ok ? a.only?.[role] ?? null : null }];
  }));
  const partner = r.version === "partner", keep = p.place_levels.slice(0, p.place_levels.indexOf(r.lowest) + 1);
  const measures = {}, splits = {};
  for (const [g, x] of Object.entries(p.measures)) for (const k of x.keys) {
    let how = "shown", path = ["measures", g, "keys", k], rule = path;
    if (r.version === "none") { how = "never"; rule = ["roles", role, "version"]; }
    else if (hidden.includes(g)) { how = "never"; rule = ["roles", role, "hidden", g]; }
    else if (partner) {
      how = x.partners; rule = ["measures", g, "partners"];
      if (g === "refusals_referrals_deaths" && !set("partners_see_refusals_referrals_deaths").value) { how = "never"; rule = set("partners_see_refusals_referrals_deaths").path; }
    }
    measures[k] = { how, group: g, path: rule, listed: path };
  }
  const COLUMN_SPLITS = { below_facility: ["community", "locality", "city"] };
  const wide = set("areas_see_whole_campaign_figures_in_notes");
  for (const [g, x] of Object.entries(p.splits)) for (const k of x.keys) {
    let how = "shown", path = ["splits", g, "keys", k], rule = path;
    if (r.version === "none") { how = "never"; rule = ["roles", role, "version"]; }
    else if (hidden.includes(g)) { how = "never"; rule = ["roles", role, "hidden", g]; }
    else if (partner && x.partners === "never") { how = "never"; rule = ["splits", g, "partners"]; }
    else if (g === "places" && !keep.includes(COLUMN_SPLITS.below_facility.includes(k) ? "community" : k)) { how = "never"; rule = ["roles", role, "lowest"]; }
    else if ((k === "check_reason" || k === "issue_finding") && covers !== "all" && !wide.value) { how = "never"; rule = wide.path; }
    splits[k] = { how, group: g, path: rule, listed: path };
  }
  return { role, label: r.label, plain: r.plain, covers, coversPath, lowest: r.lowest, version: r.version, hidden, actions, measures, splits,
    hidesWholeCampaignText: covers !== "all" && !wide.value,
    smallCounts: partner ? { under: set("partner_smallest_count").value, path: set("partner_smallest_count").path } : null };
}

/** Columns of one table that a role may read, or null when it gets none of the table. */
export function tableColumns(P, tenant, role, table, columns) {
  const p = P.data, t = p.tables[table], r = roleRules(P, tenant, role);
  if (!t || r.version !== "internal") return null;
  const drop = new Set(p.columns.nobody); if (p.columns.visit_tables.includes(table)) { [...p.columns.visit_times, ...p.columns.visit_reasons].forEach((c) => drop.add(c)); columns.forEach((c) => { if (!p.columns.visit_open.includes(c)) drop.add(c); }); }
  if (t.needs.every((g) => r.hidden.includes(g))) return null;
  if (r.hidden.includes("distributors") && p.columns.per_distributor.includes(table)) return null;
  if (r.hidden.includes("distributors")) { p.columns.distributors.forEach((c) => drop.add(c)); if (p.columns.distributor_code_in_id_of.includes(table)) drop.add("id"); }
  if (r.hidden.includes("exact_places") && !p.columns.facility_positions_in.includes(table)) p.columns.exact_places.forEach((c) => drop.add(c));
  if (p.place_levels.indexOf(r.lowest) < p.place_levels.indexOf("community")) p.columns.below_facility.forEach((c) => drop.add(c));
  if (r.hidden.includes("whole_lga_results")) p.splits.whole_lga_results.keys.forEach((c) => drop.add(c));
  if (r.hidesWholeCampaignText) for (const c of p.columns.whole_campaign_text) { const [name, checks] = c.split("_in_checks"); if (checks === undefined || table === "fact_area_check") drop.add(name); }
  // A hidden group's columns go too, under the same names; and the facility table's procedure columns count as procedure checks.
  for (const g of r.hidden) for (const c of [...(p.measures[g]?.keys ?? []), ...(g === "procedure_checks" ? columns.filter((x) => x.startsWith("check_share")) : [])]) drop.add(c);
  return columns.filter((c) => !drop.has(c));
}

/** Someone who works on every campaign of their tenant. Only they get an earlier campaign, which isn't in the policy: nobody can be assigned to it. */
export const allCampaigns = (P, w) => w.campaigns.length === Object.keys(P.data.tenants[w.tenant].campaigns).length;
/** Earlier campaigns there are, by name. Another one stays closed until it is added here. */
export const EARLIER = ["Bed nets 2025"];

const today = (now) => now.toISOString().slice(0, 10);

/** Token claims -> what this person may do and see. The one place where a person's access is worked out. */
export function resolve(P, claims, { now = new Date() } = {}) {
  const p = P.data, tenant = claims?.tenant;
  if (!claims || typeof claims !== "object") return no("NO_SIGN_IN", "There is no sign-in.", ["roles"]);
  if (typeof tenant !== "string" || !Object.hasOwn(p.tenants, tenant)) return no("UNKNOWN_TENANT", "This sign-in is not for a tenant in the policy.", ["tenants"]);
  const T = p.tenants[tenant], held = claims.realm_access?.roles;
  if (!Array.isArray(held)) return no("NO_ROLE", "The sign-in names no role.", ["roles"]);
  const mine = [...new Set(held)].filter((r) => typeof r === "string" && Object.hasOwn(p.roles, r));
  if (!mine.length) return no("NO_ROLE", "The sign-in has no role that this policy knows.", ["roles"]);
  const one = setting(P, tenant, "one_role_and_one_area");
  // Two roles are refused even when the setting is looser: nobody has decided which role would win.
  if (mine.length > 1) return no("TWO_ROLES", `The sign-in has ${mine.length} roles (${mine.join(", ")}). One person has one role.`, one.path);
  const role = mine[0], rules = roleRules(P, tenant, role);
  const base = { ok: true, tenant, tenantLabel: T.label, rows: T.rows, username: claims.preferred_username ?? null, ...rules };
  if (rules.version === "none") return { ...base, places: [], campaigns: [] };

  const areas = claims.areas;
  if (!Array.isArray(areas) || !areas.length || areas.some((a) => typeof a !== "string")) return no("NO_AREA", "The sign-in does not say which places this person covers.", rules.coversPath);
  let places;
  if (rules.covers === "all") {
    if (!areas.includes("*")) return no("NO_AREA", "This role covers the whole campaign, but the sign-in doesn't say so.", rules.coversPath);
    places = "all";
  } else {
    const depth = DEPTH[rules.covers], given = role === "supervisor" && rules.covers === "lga" ? areas.map((a) => a.split("/").slice(0, 2).join("/")) : areas;
    places = [];
    for (const a of new Set(given)) {
      const parts = a.split("/");
      if (parts.length !== depth || !parts.every((x) => PLACE.test(x))) return no("WRONG_AREA", `"${a}" is not ${rules.covers === "lga" ? "a district" : `a ${rules.covers}`}, which is what this role covers.`, rules.coversPath);
      places.push(Object.fromEntries(parts.map((x, i) => [LEVELS[i], x])));
    }
    if (places.length > 1 && one.value) return no("TWO_AREAS", `The sign-in names ${places.length} places. One person covers one.`, one.path);
  }
  if (!Array.isArray(claims.campaigns) || !claims.campaigns.length) return no("NO_CAMPAIGN", "The sign-in does not say which campaigns this person works on.", ["tenants", tenant, "campaigns"]);
  const ends = setting(P, tenant, "access_ends_with_campaign");
  const assigned = Object.keys(T.campaigns).filter((c) => claims.campaigns.includes("*") || claims.campaigns.includes(c));
  if (!assigned.length) return no("NO_CAMPAIGN", "None of the campaigns in this sign-in are in the policy.", ["tenants", tenant, "campaigns"]);
  const campaigns = assigned.filter((c) => !ends.value || T.campaigns[c].last_day >= today(now));
  if (!campaigns.length) return no("ENDED", "The campaign is over, and access ends with it.", ends.path);
  return { ...base, places, campaigns, endsWithCampaign: ends.value };
}

/** May they do this? -> { ok, text, path, only } */
export function canDo(P, who, action) {
  if (!who?.ok) return { ok: false, text: who?.text ?? "No access.", path: who?.path ?? ["roles"] };
  const a = own(who.actions, action);
  if (!a) return no("UNKNOWN_ACTION", "The policy has no such action, so nobody may do it.", ["actions"]);
  const label = P.data.actions[action].label;
  return { ok: a.ok, path: a.path, only: a.only, text: a.ok ? `${who.label}s may: ${lower(label)}${a.only ? `, ${a.only}` : ""}.` : `"${label}" is not open to ${who.label.toLowerCase()}s.` };
}
/** A name like "constructor" must not find something that every JavaScript object has. */
const own = (o, k) => typeof k === "string" && Object.hasOwn(o, k) ? o[k] : undefined;
const lower = (s) => s[0].toLowerCase() + s.slice(1);

/** May they see this measure, split this way, for this place? -> { ok, text, path, smallCounts } */
export function canSee(P, who, { measure, splits = [], place = null, campaign = null, shownUnder = null }) {
  if (!who?.ok) return { ok: false, text: who?.text ?? "No access.", path: who?.path ?? ["roles"] };
  const act = canDo(P, who, "view");
  if (!act.ok) return act;
  const name = (kind, g) => P.data[kind][g].label;
  const m = own(who.measures, measure);
  if (!m) return no("UNKNOWN_MEASURE", "This measure is in no group of the policy, so it is hidden from everyone.", ["measures"]);
  if (m.how === "never") return no("HIDDEN_MEASURE", `"${name("measures", m.group)}" is hidden for ${who.label.toLowerCase()}s.`, m.path);
  for (const s of splits) {
    const x = own(who.splits, s);
    if (!x) return no("UNKNOWN_SPLIT", "This split is in no group of the policy, so it is hidden from everyone.", ["splits"]);
    if (x.how === "never") return no("HIDDEN_SPLIT", x.group === "places" ? `${who.label}s see figures by ${P.data.place_names[who.lowest].replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())}, not for smaller places.` : `"${name("splits", x.group)}" is hidden for ${who.label.toLowerCase()}s.`, x.path);
    if (m.how === "area_totals" && !["campaign_and_time", "places"].includes(x.group)) return no("AREA_TOTALS_ONLY", `"${name("measures", m.group)}" is shown to partners by area only, not split by "${name("splits", x.group)}".`, m.path);
  }
  if (campaign && !who.campaigns.includes(campaign)) return no("OTHER_CAMPAIGN", "That campaign is not in their sign-in, or it has ended.", ["tenants", who.tenant, "campaigns"]);
  if (place && !covers(who, place)) return no("OTHER_PLACE", `${place} is outside the places this person covers.`, who.coversPath);
  return { ok: true, path: m.path, text: `"${name("measures", m.group)}" is open to ${who.label.toLowerCase()}s${who.places === "all" ? "" : ", for their own places"}.`, smallCounts: who.smallCounts };
}
export const covers = (who, place) => {
  if (typeof place !== "string" || !place) return false;
  if (who.places === "all") return true;
  const parts = place.split("/");
  return who.places.some((p) => Object.values(p).every((v, i) => parts[i] === v));
};
export const placeText = (places) => places === "all" ? "Whole campaign" : places.length ? places.map((p) => Object.values(p).reverse().join(", ")).join(" and ") : "Nowhere";
export const pathText = (P, path) => {
  const at = P.line(path);
  return { line: at, path: path.join(" > "), text: P.text.split("\n")[at - 1]?.trim() ?? "" };
};
export const claimsOf = (person, tenant) => ({ tenant: person.tenant ?? tenant, preferred_username: person.username, realm_access: { roles: person.roles }, areas: person.areas, campaigns: person.campaigns });

/** The folders of a bucket this person may read from, as "prefix/". Empty when none. */
export function foldersOf(P, who, bucket) {
  const b = own(P.data.files, bucket); if (!who?.ok || !b) return [];
  const out = new Map(), depth = who.places === "all" ? 0 : DEPTH[who.covers];
  for (const [folder, x] of Object.entries(b.folders)) {
    if (x.version !== who.version || !who.actions[x.action]?.ok) continue;
    const levels = [...folder.matchAll(/\{(state|lga|ward|facility)\}/g)].map((m) => m[1]);
    if (levels.length < depth) continue; // the folder holds more places than this person covers
    for (const place of who.places === "all" ? [{}] : who.places) {
      let f = folder.replace("{rows}", who.rows);
      for (const l of levels) { if (!place[l]) { f = f.slice(0, f.indexOf(`{${l}}`)); break; } f = f.replace(`{${l}}`, place[l]); }
      if (!out.has(f)) out.set(f, ["files", bucket, "folders", folder]);
    }
  }
  return [...out].map(([prefix, path]) => ({ prefix, path })).filter((x, _, all) => !all.some((y) => y !== x && x.prefix.startsWith(y.prefix)));
}
/** May they read this file? The key must be inside one of their folders; odd keys are refused. */
export function canRead(P, who, bucket, key) {
  if (!who?.ok) return { ok: false, text: who?.text ?? "No access.", path: who?.path ?? ["roles"] };
  if (typeof key !== "string" || key.split("/").some((x) => x === "" || x === "." || x === "..") || /[\\%\x00-\x1f]/.test(key)) return no("ODD_KEY", "That is not a file name we use.", ["files"]);
  const hit = foldersOf(P, who, bucket).find((f) => key.startsWith(f.prefix));
  return hit ? { ok: true, path: hit.path, text: "The file is in one of their folders.", seconds: P.data.time_limits.signed_link_minutes * 60 } : no("OTHER_FOLDER", "This file is not in a folder open to them.", ["files", ...(P.data.files[bucket] ? [bucket] : [])]);
}
