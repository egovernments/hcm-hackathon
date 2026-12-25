// The made-up directory: who holds a role at a place. Everybody is found by role and place; an address is never taken from anywhere else.
import { join } from "node:path";
import { readYaml } from "./yaml.mjs";
import { EVERYWHERE, LEVELS, placeAt } from "./places.mjs";

export function loadDirectory({ file = join(import.meta.dirname, "directory.yaml"), places }) {
  const { data } = readYaml(file), known = new Set([EVERYWHERE, ...places]);
  const { roles, holders = {}, languages = {}, vacant = [] } = data;
  for (const [id, r] of Object.entries(roles)) {
    if (!(r.level in LEVELS)) throw new Error(`directory.yaml: ${id} has the unknown level "${r.level}"`);
    if (r.also && r.also !== "email") throw new Error(`directory.yaml: ${id} has "also: ${r.also}"; only email is possible`);
    if (r.up && !Object.hasOwn(roles, r.up)) throw new Error(`directory.yaml: ${id} names "${r.up}", which is no role`);
  }
  /** The holder of a role for a place: at the place itself or, if it is smaller, at the one around it. null when there is nobody. */
  function find(role, place) {
    if (typeof role !== "string" || !Object.hasOwn(roles, role) || !known.has(place)) return null;
    const r = roles[role], at = placeAt(place, r.level);
    if (!at || !known.has(at)) return null;
    const id = `${role}@${at}`;
    return vacant.includes(id) ? null : { id, role, role_label: r.label, place: at, holder: holders?.[id] ?? 1, channel: r.channel, ...(r.also && { also: r.also }), language: languages?.[id] ?? r.language ?? "en" };
  }
  return {
    find,
    /** One level up from here, or null at the top. */
    up({ role, place }) { const next = Object.hasOwn(roles, role) ? roles[role].up : null; return next ? find(next, place) : null; },
    label: (role) => (Object.hasOwn(roles, role) ? roles[role].label : role),
    roles: () => Object.entries(roles).map(([id, r]) => ({ id, label: r.label })),
    places: (level) => [...known].filter((p) => p !== EVERYWHERE && p.split("/").length === LEVELS[level]),
    knows: (place) => known.has(place),
    allPlaces: () => [...known].filter((p) => p !== EVERYWHERE),
  };
}
