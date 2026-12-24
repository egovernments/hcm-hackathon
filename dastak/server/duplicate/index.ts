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
 * Dastak's own record of the doors it filed (`server/db/visits.ts`) is asked
 * too, in parallel and inside the same budget (#300). Measured on 23 Dec, HCM
 * already finds a household 50 ms after its save, so this is not about lag:
 * it is the answer when HCM's search fails or runs out of budget, which used
 * to be a silent "clear" at a door filed minutes ago.
 *
 * A radius search scoped to a boundary answers in 50 ms; the same search
 * unscoped takes 5.5 seconds, which does not fit in the budget. So the answer
 * always comes from scoped searches: the tenant's own boundary, where every
 * household Dastak writes is filed, plus any learned for this patch of ground.
 * The unscoped search only runs in the background, to learn the others. See
 * `hints.ts`.
 */

import type { DuplicateCheckRequest, DuplicateCheckResponse } from '../../contracts';
import { tenantBoundaryCode, type HcmClient, type NearbyHousehold } from '../hcm';
import { loadTenantConfig } from '../../config';
import { loadBrainConfig } from '../brain/config';
import { recentDoorsNear, type RecordedDoor } from '../db/visits';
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
  /** Dastak's own record of filed doors. Defaults to the visit store. */
  recordedDoors?: typeof recentDoorsNear;
  now?: () => number;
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
  const startedAt = Date.now();
  const config = loadTenantConfig();
  const radiusM = deps.radiusM ?? config.duplicateRadiusM;
  const budgetMs = deps.budgetMs ?? DUPLICATE_BUDGET_MS;
  const searchRadiusM = effectiveRadiusM(radiusM, request.accuracyM);
  const now = deps.now?.() ?? Date.now();
  const since = new Date(now - config.duplicateRecordHours * 3_600_000).toISOString();
  const recordedDoors = deps.recordedDoors ?? recentDoorsNear;

  // `null` is "we never got an answer", which is not the same as "no matches"
  // and must not be read out as "clear, go ahead" without a caveat.
  const [nearby, recorded] = await Promise.all([
    // Deliberately swallowed: the reason belongs in the server log, not in a
    // worker's ear, and the answer is the same either way.
    withBudget(search(request, searchRadiusM, deps.client), budgetMs, null).catch(() => null),
    withBudget(
      recordedDoors(request.lat, request.lng, searchRadiusM, since),
      budgetMs,
      null,
    ).catch(() => null),
  ]);

  const answer = decide(nearby, recorded);
  // Step, status and counts only: never a position, an id or a name.
  console.log(
    `duplicate check: status=${answer.logStatus} hcm=${nearby ? nearby.length : 'failed'} ` +
      `record=${recorded ? recorded.length : 'failed'} ms=${Date.now() - startedAt}`,
  );
  if (nearby) learnFrom(request.lat, request.lng, nearby);
  return answer.response;
}

/**
 * One answer from both sources.
 *
 * A door either one found is a possible match. With nothing found, "clear" is
 * only said when HCM answered: Dastak's record knows only Dastak's doors, so
 * its silence says nothing about a door another app filed.
 */
function decide(
  nearby: NearbyHousehold[] | null,
  recorded: RecordedDoor[] | null,
): { response: DuplicateCheckResponse; logStatus: string } {
  const fromHcm = nearby?.[0];
  const fromRecord = recorded?.[0];

  if (!fromHcm && !fromRecord) {
    if (nearby === null) {
      return {
        response: { status: 'clear', spoken: duplicateLines().couldNotCheck },
        logStatus: 'could_not_check',
      };
    }
    return { response: { status: 'clear', spoken: duplicateLines().clear }, logStatus: 'clear' };
  }

  // HCM's id is the one a revisit reads; the record's is the same household
  // when the save returned it.
  const householdId =
    (fromHcm && (fromHcm.id || fromHcm.clientReferenceId)) || fromRecord?.householdId || 'unknown';
  return {
    response: {
      status: 'possible_match',
      match: {
        householdId,
        // Household search does not carry the delivery date. Until the task
        // lookup is wired, say when we know and stay silent when we do not —
        // inventing a date at a door would be worse than omitting it.
        servedOn: '',
        delivered: [],
      },
      spoken: duplicateLines().match,
    },
    logStatus: fromHcm ? 'possible_match' : 'possible_match_record_only',
  };
}

let scanning = false;

/**
 * Search the tenant's boundary and any learned for this cell, in parallel.
 *
 * A cell with nothing learned also gets an unscoped search, which is **not**
 * awaited: it outlives this answer and teaches the next door which other
 * boundaries have households here. Only one of those runs at a time: on the
 * sandbox, two at once slow a scoped search from 50 ms to 3-7 s.
 */
async function search(
  request: DuplicateCheckRequest,
  radiusM: number,
  client: HcmClient,
): Promise<NearbyHousehold[]> {
  const { lat, lng } = request;
  const learned = boundaryHints(lat, lng);
  const home = tenantBoundaryCode();
  const codes = [...new Set([...(home ? [home] : []), ...learned])];

  // No boundary configured or learned: the unscoped search is all there is.
  if (!codes.length) {
    const unscoped = client.searchHouseholdsNear(lat, lng, radiusM);
    void unscoped.then((households) => learnFrom(lat, lng, households)).catch(() => undefined);
    return unscoped;
  }

  if (!learned.length && !scanning) {
    scanning = true;
    void client
      .searchHouseholdsNear(lat, lng, radiusM)
      .then((households) => learnFrom(lat, lng, households))
      .catch(() => undefined)
      .finally(() => {
        scanning = false;
      });
  }

  const settled = await Promise.allSettled(
    codes.map((code) => client.searchHouseholdsNear(lat, lng, radiusM, code)),
  );

  const byId = new Map<string, NearbyHousehold>();
  for (const outcome of settled) {
    if (outcome.status !== 'fulfilled') continue;
    for (const household of outcome.value) byId.set(household.id, household);
  }
  // "Clear" is only said when every search answered.
  if (!byId.size && settled.some((outcome) => outcome.status === 'rejected')) {
    throw new Error('a boundary search failed');
  }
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
export function spokenForMatch(_match: NearbyHousehold): string {
  return duplicateLines().match;
}

/** Every line the duplicate check speaks: `lines.duplicate` in the SOP file. */
export function duplicateLines(): Record<'match' | 'clear' | 'couldNotCheck' | 'noLocation', string> {
  const lines = loadBrainConfig().lines.duplicate;
  return {
    match: lines.match.spoken,
    clear: lines.clear.spoken,
    couldNotCheck: lines.couldNotCheck.spoken,
    noLocation: lines.noLocation.spoken,
  };
}
