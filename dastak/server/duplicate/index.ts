/**
 * "Have we already served this door?" — M5.
 *
 * The worker says "dastak", and before they start talking the earphone has to
 * answer in one line. Three rules shape everything here:
 *
 * 1. **It informs, it never blocks.** A match is `possible_match`, never a
 *    verdict. The worker is standing at the door and can see what the database
 *    cannot; they answer "Dastak revisit" or "Dastak new house".
 * 2. **It fails open.** If HCM is unreachable or slow, the answer is `clear`
 *    with a spoken caveat. Stalling a worker at a door is worse than missing a
 *    duplicate.
 * 3. **It is fast.** A budget of 2 seconds end to end, enforced here rather
 *    than hoped for.
 *
 * Where it reads from: HCM's own household `_search` with a radius, not raw
 * Postgres. That search reads whatever database `HCM_URL` writes to, so it
 * sees a door served an hour ago by us or by another team. `DATABASE_URL` may
 * be a static snapshot (specs/SUMMARY.md, open question 1), and a duplicate
 * check that confidently says "clear" at a door we served this morning is
 * worse than no check at all.
 *
 * Two searches, not one. A radius search scoped to a boundary answers in
 * 50 ms; the same search unscoped takes 5.5 seconds, which does not fit in any
 * budget a worker would tolerate. So the fast path runs whenever a boundary is
 * known for this patch of ground, and the slow path runs otherwise — against
 * the deadline, and left running afterwards so the next door is fast. See
 * `hints.ts` for the measurements and what the approach costs.
 */

import type { DuplicateCheckRequest, DuplicateCheckResponse } from '../../contracts';
import type { HcmClient, NearbyHousehold } from '../hcm';
import { loadTenantConfig } from '../../config';
import { boundaryHints, learnBoundary } from './hints';

/**
 * The search budget.
 *
 * The promise to the worker is an answer within two seconds of saying
 * "dastak". This is the budget for the HCM call inside that, deliberately
 * short of the full two seconds so the response still has room to be built,
 * serialised and spoken without breaking the promise.
 */
export const DUPLICATE_BUDGET_MS = 1800;

export interface DuplicateCheckDeps {
  client: HcmClient;
  /** Metres. Defaults to the tenant's `duplicateRadiusM`. */
  radiusM?: number;
  budgetMs?: number;
}

/**
 * The radius actually searched.
 *
 * A phone GPS fix at a doorway is routinely worse than 30 m, and HCM stores
 * the household's own accuracy too. Searching the bare 30 m would miss a
 * household that really is the same door; searching `30 + accuracy` with no
 * cap would make every door in the street a match. Widen by the reported
 * accuracy, cap at double, and let `possible_match` carry the uncertainty —
 * which is why the response says "possible" rather than "duplicate".
 */
export function effectiveRadiusM(radiusM: number, accuracyM: number): number {
  const widened = radiusM + Math.max(accuracyM, 0);
  return Math.min(widened, radiusM * 2);
}

/** Runs `promise`, or resolves to `onTimeout` if the budget runs out first. */
async function withBudget<T>(promise: Promise<T>, ms: number, onTimeout: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const fallback = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(onTimeout), ms);
  });
  try {
    return await Promise.race([promise, fallback]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Remember every boundary a result named, so the next door is on the fast path. */
function learnFrom(lat: number, lng: number, households: NearbyHousehold[]): void {
  for (const household of households) {
    if (household.boundaryCode) learnBoundary(lat, lng, household.boundaryCode);
  }
}

export async function checkDuplicate(
  request: DuplicateCheckRequest,
  deps: DuplicateCheckDeps,
): Promise<DuplicateCheckResponse> {
  const config = loadTenantConfig();
  const radiusM = deps.radiusM ?? config.duplicateRadiusM;
  const budgetMs = deps.budgetMs ?? DUPLICATE_BUDGET_MS;
  const searchRadiusM = effectiveRadiusM(radiusM, request.accuracyM);

  // `null` is "we never got an answer", which is not the same as "no matches"
  // and must not be read out as "clear, go ahead" without a caveat.
  let nearby: NearbyHousehold[] | null = null;
  try {
    nearby = await withBudget(search(request, searchRadiusM, deps.client), budgetMs, null);
  } catch {
    // Deliberately swallowed: the reason belongs in the server log, not in a
    // worker's ear, and the answer is the same either way.
    nearby = null;
  }

  if (nearby === null) {
    return { status: 'clear', spoken: "Couldn't check for repeats. Go ahead." };
  }

  learnFrom(request.lat, request.lng, nearby);

  const closest = nearby[0];
  if (!closest) {
    return { status: 'clear', spoken: 'Clear, go ahead.' };
  }

  return {
    status: 'possible_match',
    match: {
      householdId: closest.id || closest.clientReferenceId || 'unknown',
      // Household search does not carry the delivery date. Until the task
      // lookup is wired, say when we know and stay silent when we do not —
      // inventing a date at a door would be worse than omitting it.
      servedOn: '',
      delivered: [],
    },
    spoken: spokenForMatch(closest),
  };
}

/**
 * The fast path when a boundary is known for this ground, the slow one when it
 * is not.
 *
 * On the slow path the search is deliberately **not** cancelled when the
 * caller gives up on it: it is the only thing that can teach us the boundary
 * for this cell, and the five seconds it takes are five seconds the worker is
 * already spending talking to the household.
 */
async function search(
  request: DuplicateCheckRequest,
  radiusM: number,
  client: HcmClient,
): Promise<NearbyHousehold[]> {
  const hints = boundaryHints(request.lat, request.lng);

  if (!hints.length) {
    const slow = client.searchHouseholdsNear(request.lat, request.lng, radiusM);
    // Learn even if the caller has already timed out and walked away.
    void slow
      .then((households) => learnFrom(request.lat, request.lng, households))
      .catch(() => undefined);
    return slow;
  }

  // A cell can straddle two or three communities; each is its own indexed
  // query, and all of them together still cost less than one unscoped search.
  const perHint = await Promise.all(
    hints.map((code) =>
      client
        .searchHouseholdsNear(request.lat, request.lng, radiusM, code)
        .catch(() => [] as NearbyHousehold[]),
    ),
  );

  const byId = new Map<string, NearbyHousehold>();
  for (const household of perHint.flat()) byId.set(household.id, household);
  return [...byId.values()].sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
}

/**
 * One line, short enough to hear at a door while someone is opening it.
 *
 * It ends with the two command words, because the worker's next word is the
 * answer and they should not have to wait for a prompt. Every Dastak command
 * starts with "Dastak" (`contracts/index.ts`, `Command`), so the line names
 * them in full rather than asking "same house or new?" — "new" alone is
 * ordinary speech and would not be recognised.
 *
 * **It says nothing about doses, and that is deliberate.** Household
 * `_search` returns the household, never what was handed over to it, so any
 * count here would be invented. Claiming "one child dosed" at a door where
 * three were would be worse than saying nothing: the worker would believe it.
 * `DuplicateMatch.delivered` stays empty for the same reason — see
 * `server/db/NOTES.md` for what filling it would cost.
 */
export const DUPLICATE_SPOKEN =
  'This household was already visited near here. Say Dastak revisit or Dastak new house.';

export function spokenForMatch(_match: NearbyHousehold): string {
  return DUPLICATE_SPOKEN;
}
