/**
 * Photos as evidence of a dose. When the photos clearly show the right pack
 * handed to a child's family and the worker was heard asking them to give it,
 * the child counts as delivered, but not as seen swallowing it: the worker is
 * reminded to confirm that. The model reports the two facts; this code decides.
 */

import type { VisitCapture, VisitResult } from '../../contracts';
import type { BrainTenantConfig } from './config';
import { normWords, quoted, saidNotGiven } from './merge';
import type { RawDeliveryLine, RawModelResult } from './schema';

export interface Handover {
  raw: RawModelResult;
  /** Indices of children counted as delivered whose swallowing is unconfirmed. */
  unconfirmed: number[];
}

/** "Don't give him the dose" and "if he is well, give it" ask for nothing. */
const NOT_A_REQUEST = /\b(if|not|never|don t|won t)\b/;

function packIsRight(raw: RawModelResult, line: RawDeliveryLine, config: BrainTenantConfig): boolean {
  const years = raw.individuals[line.individualIndex]?.ageYears;
  if (years === null || years === undefined) return false;
  const months = Math.round(years * 12);
  const band = config.campaign.ageBands.find(
    (b) => months >= b.minAgeMonths && months <= b.maxAgeMonths,
  );
  const due = config.products.find((p) => p.ageBandId === band?.id);
  return !!due && normWords(line.packGiven ?? '') === normWords(due.name);
}

/** Who was unconfirmed last round, matched by name, or by place when unnamed. */
function carried(
  previous: (VisitResult & { unconfirmed?: number[] }) | undefined,
  raw: RawModelResult,
): Set<number> {
  const found = (previous?.unconfirmed ?? []).map((old) => {
    const name = normWords(previous?.individuals[old]?.name ?? '');
    const byName = name ? raw.individuals.findIndex((p) => normWords(p.name) === name) : -1;
    return byName >= 0 ? byName : old;
  });
  return new Set(found);
}

export function applyHandover(
  raw: RawModelResult,
  previous: VisitResult | undefined,
  capture: VisitCapture,
  config: BrainTenantConfig,
): Handover {
  const before = carried(previous, raw);
  const sick = new Set(
    raw.eligibility.filter((e) => e.sick || e.fever).map((e) => e.individualIndex),
  );
  const watched = config.sopScenarios
    .flatMap((s) => s.requiredActions)
    .filter((step) => step.watched)
    .map((step) => step.id);
  const confirmedNow = raw.sop.some((s) => watched.includes(s.id) && s.status === 'covered');
  const takenBack = saidNotGiven(raw, config, capture.transcript);
  const photos = capture.frames.length > 0 && !raw.photos.unclear;

  const unconfirmed: number[] = [];
  const delivery = raw.delivery.map((line) => {
    const i = line.individualIndex;
    if (before.has(i)) {
      // Kept until the worker confirms it; a refusal, absence or referral replaces it.
      if (line.status === 'pending' && !takenBack) {
        unconfirmed.push(i);
        return { ...line, status: 'delivered' as const };
      }
      if (line.status === 'delivered' && !confirmedNow) unconfirmed.push(i);
      return line;
    }
    const asked = line.giveQuote ?? '';
    const handedOver =
      line.status === 'pending' &&
      photos &&
      line.photoHandover === true &&
      !sick.has(i) &&
      packIsRight(raw, line, config) &&
      quoted(capture.transcript, asked) &&
      !NOT_A_REQUEST.test(normWords(asked));
    if (!handedOver) return line;
    unconfirmed.push(i);
    return { ...line, status: 'delivered' as const };
  });

  const hcmOutcome = unconfirmed.length ? 'delivered' : raw.hcmOutcome;
  return { raw: { ...raw, delivery, hcmOutcome }, unconfirmed };
}
