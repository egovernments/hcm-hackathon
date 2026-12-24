// A narrowed report as the file service wants it. The reading page asks the file service for the same thing, so page and file start from one description.
// Only plain functions here: the app loads this without the sharing service's own packages.
export const LEVELS = ["state", "lga", "ward", "facility", "community"];
export function placeLabel(path) {
  if (path === "*") return "All areas";
  if (!path) return "No area";
  const p = path.split("|"), last = p.at(-1);
  return p.length === 1 ? last : p.length === 2 ? last : `${last}${p.length === 3 ? " ward" : ""}, ${p[p.length === 3 ? 1 : 2]}${p.length > 3 ? " ward" : ""}`;
}
export const nameOf = (code) => code === "*" ? "all areas" : code.split("|").at(-1);
export const namesOf = (codes) => { const l = codes.map(nameOf); return l.length < 2 ? l.join("") : l.length < 5 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : `${l.slice(0, 3).join(", ")} and ${l.length - 3} more`; };
/** Names the limits as report filters too, so the first page shows them. forPartners: whether the access policy lets this person share with partners. */
export function fileSpec(scoped, reach, who, forPartners) {
  const asked = scoped.spec.sections.filter((s) => s.query?.kind).map((s) => s.query.filters ?? []), key = (f) => JSON.stringify([f.dimension, f.op ?? "eq", f.value]), had = new Set(scoped.limits.map(key));
  const shared = (asked[0] ?? []).filter((f) => !had.has(key(f)) && asked.every((l) => l.some((g) => key(g) === key(f)))), some = [...scoped.limits, ...shared].filter((f) => f.op === "in" && LEVELS.includes(f.dimension)).at(-1); // a limit that every part has is the report's own: "only these two districts"
  const lines = [scoped.spec.subtitle.replace(/\.$/, ""), some ? `Only ${namesOf(some.value)}` : reach === "*" ? "" : `Area: ${placeLabel(reach)}`, scoped.covers ? `Covers the ${scoped.covers.text}` : ""].filter(Boolean);
  // The words in a partner's version are settled here, so the file keeps them: page, message and file then say the same. A part with
  // its own figures never gets this far for a partner; should one ever, its mark keeps it out of the file as well.
  const sections = scoped.forPartner ? scoped.spec.sections.map((s) => s.data ? { ...s, internalOnly: true } : s.query?.kind ? { ...s, internalOnly: false } : s) : scoped.spec.sections;
  // Only those who may share with partners make files for them. One of our own people who got a partner version has an internal file, with their own figures.
  const audience = scoped.spec.audience === "partner" && who && who.role !== "partner" && !forPartners ? "internal" : scoped.spec.audience;
  return { ...scoped.spec, audience, sections, filters: [...scoped.limits, ...shared], subtitle: lines.reduce((a, x) => a ? `${a}${/[?!]$/.test(a) ? "" : "."} ${x}` : x, "") };
}
