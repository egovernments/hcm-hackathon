// Reads agents.yaml and refuses anything it doesn't know. An agent file with a mistake stops the start, not a message later.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

export const LEVELS = ["never", "log", "alert", "ask", "act"];
export const KINDS = ["stock", "data", "coverage", "safety", "coordinator"];
const KEYS = new Set(["kind", "name", "job", "role", "hcm_role", "may", "facts", "joined_by"]);
const text = (v) => typeof v === "string" && v.trim().length > 0;

/** -> Map of id -> agent, one for each kind and district. */
export function loadAgents(file = join(import.meta.dirname, "agents.yaml")) { return buildAgents(parse(readFileSync(file, "utf8"))); }

export function buildAgents(data) {
  const problems = [], out = new Map();
  const kinds = Array.isArray(data?.agents) ? data.agents : [], districts = Array.isArray(data?.districts) ? data.districts : [];
  if (!kinds.length || !districts.length) problems.push(`"districts" and "agents" must both be lists with something in them`);
  for (const a of kinds) problems.push(...faults(a, kinds).map((x) => `${a?.kind ?? "an agent without kind"}: ${x}`));
  if (new Set(kinds.map((a) => a?.kind)).size !== kinds.length) problems.push("a kind stands there twice");
  if (!problems.length) for (const place of districts) {
    if (!text(place) || place.split("/").length !== 2) { problems.push(`"${place}" is not a district such as State/District`); continue; }
    const district = place.split("/")[1], end = district.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
    for (const a of kinds) {
      const id = `${a.kind}-${end}`;
      if (out.has(id)) problems.push(`two agents would be called ${id}`);
      out.set(id, Object.freeze({ id, ...a, name: a.name.replace("{district}", district), place, reports_to: { role: a.role, place }, joined_by: a.joined_by && `${a.joined_by}-${end}` }));
    }
  }
  if (problems.length) throw new Error(`agents.yaml can't be used:\n- ${problems.join("\n- ")}`);
  return out;
}

function faults(a, all) {
  const out = Object.keys(a ?? {}).filter((k) => !KEYS.has(k)).map((k) => `unknown field "${k}"`);
  if (!KINDS.includes(a?.kind)) out.push(`the kind is one of ${KINDS.join(", ")}`);
  for (const k of ["name", "job", "role", "hcm_role"]) if (!text(a?.[k])) out.push(`"${k}" is missing`);
  if (!Object.keys(a?.may ?? {}).length) out.push(`"may" is empty`);
  for (const [action, level] of Object.entries(a?.may ?? {})) if (!LEVELS.includes(level)) out.push(`"${action}" has the unknown level "${level}"`);
  if (!Array.isArray(a?.facts) || !a.facts.every(text)) out.push(`"facts" must be a list of names`);
  if (a?.joined_by && (a.joined_by !== "coordinator" || !all.some((x) => x?.kind === "coordinator"))) out.push(`"joined_by" can only be coordinator, and there must be one`);
  return out;
}

/** Is this place the area itself, or inside it? Compared part by part, so "A/Bel" doesn't cover "A/Belozu". */
export function covers(area, place) {
  if (!text(area) || !text(place)) return false;
  const a = area.split("/"), p = place.split("/");
  return a.length <= p.length && a.every((x, i) => x === p[i]) && p.every(Boolean);
}
