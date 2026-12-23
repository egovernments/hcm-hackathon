/**
 * The three hooks the visit routes call. Each hashes the photos, keeps the
 * facts and drops the rest, and none of them can fail a visit: a missing
 * evidence row is a gap on the supervisor page, while a refused visit is a
 * child not counted.
 */

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import { skipEvidence, visitEvidence, type VisitEvidence } from './evidence';
import { saveEvidence } from './store';

async function keep(build: () => Promise<VisitEvidence>): Promise<VisitEvidence | null> {
  try {
    return await saveEvidence(await build());
  } catch (err) {
    console.error('visit evidence not built:', err instanceof Error ? err.message : 'unknown error');
    return null;
  }
}

/** After `analyse`: the only call that carries the photos. */
export function recordAnalysed(capture: VisitCapture, result: VisitResult): Promise<VisitEvidence | null> {
  return keep(() => visitEvidence('analysed', capture, result));
}

/** After `confirm` has written to HCM: the facts as filed, and the household id HCM gave. */
export function recordConfirmed(
  capture: VisitCapture,
  result: VisitResult,
  hcmHouseholdId: string | null = null,
): Promise<VisitEvidence | null> {
  return keep(async () => ({ ...(await visitEvidence('confirmed', capture, result)), hcmHouseholdId }));
}

/** After `skip` has written to HCM, filed as a closed household. */
export function recordSkipped(skip: SkipRecord, hcmHouseholdId: string | null = null): Promise<VisitEvidence | null> {
  return keep(async () => ({ ...(await skipEvidence(skip)), hcmHouseholdId }));
}
