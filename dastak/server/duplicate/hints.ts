/**
 * Boundary hints — what makes the duplicate check fast enough to use.
 *
 * Measured against tenant `kb` on 2026-12-22:
 *
 * | household `_search`                 | time   |
 * |-------------------------------------|--------|
 * | `searchRadius` alone                | 5.5 s  |
 * | `searchRadius` + `boundaryCode`     | 0.05 s |
 *
 * A hundredfold, and the reason is in the schema: there is **no index on
 * `address(latitude, longitude)`**, so a bare radius search computes an
 * `acos` over every household in the tenant. `address.localitycode` *is*
 * indexed (`idx_localityCode`), so adding a boundary turns the same query into
 * an index scan over a few hundred rows.
 *
 * The worker cannot speak a boundary code and `DuplicateCheckRequest` does not
 * carry one. The tenant's own boundary (`boundaryCode` in the tenant config) is
 * always searched; this cache holds any **other** boundaries seen on the ground.
 * Every search result names the boundary of each household it found; those
 * codes are remembered against a coarse grid cell.
 *
 * What this costs: a household filed under another boundary is invisible to
 * the first check in its cell, which only searches the tenant's own, and a
 * household filed under no boundary at all is never found.
 *
 * In-process and deliberately so: this is a cache, not state. It is lost on
 * redeploy and nothing depends on it surviving.
 */

/**
 * Grid resolution, in decimal places of latitude and longitude.
 *
 * Two places is about 1.1 km — roughly one community, and far larger than any
 * duplicate radius, so a door and the door before it land in the same cell.
 * Finer would be more precise and would miss more often at cell edges, which
 * is the wrong trade for a hint.
 */
const CELL_DECIMALS = 2;

/**
 * Codes kept per cell.
 *
 * A cell can legitimately span two or three communities, and all of them get
 * searched in parallel on the fast path. The cap stops a dense cell from
 * turning one fast query into twenty.
 */
const MAX_CODES_PER_CELL = 4;

/** Cells kept at all. A worker walks one settlement; this is generous. */
const MAX_CELLS = 256;

const cells = new Map<string, Set<string>>();

function cellKey(lat: number, lng: number): string {
  return `${lat.toFixed(CELL_DECIMALS)},${lng.toFixed(CELL_DECIMALS)}`;
}

/** Boundary codes worth trying for this point, most recently learned first. */
export function boundaryHints(lat: number, lng: number): string[] {
  return [...(cells.get(cellKey(lat, lng)) ?? [])];
}

/** Remember that `boundaryCode` has real households near this point. */
export function learnBoundary(lat: number, lng: number, boundaryCode: string): void {
  if (!boundaryCode) return;

  const key = cellKey(lat, lng);
  const codes = cells.get(key) ?? new Set<string>();

  // Re-inserting moves a code to the end, so the oldest is the one dropped.
  codes.delete(boundaryCode);
  codes.add(boundaryCode);
  while (codes.size > MAX_CODES_PER_CELL) {
    const oldest = codes.values().next().value;
    if (oldest === undefined) break;
    codes.delete(oldest);
  }

  cells.delete(key);
  cells.set(key, codes);
  while (cells.size > MAX_CELLS) {
    const oldest = cells.keys().next().value;
    if (oldest === undefined) break;
    cells.delete(oldest);
  }
}

/** Test seam. The cache would otherwise outlive a test's assumptions. */
export function clearBoundaryHints(): void {
  cells.clear();
}
