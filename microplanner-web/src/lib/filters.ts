// Finding things in a large plan (hundreds of villages, about 200 open issues): search and filters over data the
// screen already has. No UI here.

import type { Location } from "../api/types";

/** Lower case, without accents and extra spaces: "Dembé " and "dembe" are the same. */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Every word of the query is somewhere in the text. An empty query matches everything. */
export function matches(text: string, query: string): boolean {
  const words = normalise(query).split(" ").filter(Boolean);
  const haystack = normalise(text);
  return words.every((w) => haystack.includes(w));
}

export interface SiteFilter {
  query: string;
  areaId: string; // "" = every health area
}

export interface SiteMatch {
  site: Location;
  /** The villages to show: all of the site's, or only those the query found. */
  villages: Location[];
  /** The site is here because of one of its villages: open its list. */
  byVillage: boolean;
}

/**
 * The sites to show. A site whose name (or health area) matches shows all its villages; otherwise a site shows up
 * with only its villages that match.
 */
export function filterSites(sites: Location[], villages: Location[], filter: SiteFilter): SiteMatch[] {
  const bySite = new Map<string, Location[]>();
  for (const v of villages) if (v.served_by_id) bySite.set(v.served_by_id, [...(bySite.get(v.served_by_id) ?? []), v]);
  const out: SiteMatch[] = [];
  for (const site of sites) {
    if (filter.areaId && site.parent_id !== filter.areaId) continue;
    const own = bySite.get(site.id) ?? [];
    if (matches(`${site.name} ${site.parent_name ?? ""}`, filter.query)) {
      out.push({ site, villages: own, byVillage: false });
      continue;
    }
    const found = own.filter((v) => matches(`${v.name} ${v.boundary_code ?? ""}`, filter.query));
    if (found.length) out.push({ site, villages: found, byVillage: true });
  }
  return out;
}
