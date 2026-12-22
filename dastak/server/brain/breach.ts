/**
 * A sick child who was given the dose. Used by the brain, the confirm route
 * and Dastak's own record, so all three agree.
 */

import type { DeliveryLine, VisitResult } from '../../contracts';

export const SICK_CHILD_DOSED = 'sick child dosed';

export interface Breach {
  line: DeliveryLine;
  fever: boolean;
  /** True once a referral for this child, reason child sick, is recorded. */
  referred: boolean;
}

export function sickChildrenDosed(result: Pick<VisitResult, 'delivery' | 'eligibility'>): Breach[] {
  const eligibility = Array.isArray(result.eligibility) ? result.eligibility : [];
  return result.delivery.flatMap((line) => {
    if (line?.status !== 'delivered') return [];
    const heard = eligibility.filter((e) => e?.individualIndex === line.individualIndex);
    const fever = heard.some((e) => e.fever === true);
    if (!fever && !heard.some((e) => e.sick === true)) return [];
    return [{ line, fever, referred: line.referralReason === 'child_sick' }];
  });
}
