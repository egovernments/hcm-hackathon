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
    return saveEvidence(await build());
  } catch (err) {
    console.error('visit evidence not built:', err instanceof Error ? err.message : 'unknown error');
    return null;
  }
}

/** After `analyse`: the only call that carries the photos. */
export function recordAnalysed(capture: VisitCapture, result: VisitResult): Promise<VisitEvidence | null> {
  return keep(() => visitEvidence('analysed', capture, result));
}

/** After `confirm` has written to HCM: the facts as filed. */
export function recordConfirmed(capture: VisitCapture, result: VisitResult): Promise<VisitEvidence | null> {
  return keep(() => visitEvidence('confirmed', capture, result));
}

/** After `skip` has written to HCM. */
export function recordSkipped(skip: SkipRecord): Promise<VisitEvidence | null> {
  return keep(() => skipEvidence(skip));
}
