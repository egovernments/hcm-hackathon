/** Synthetic evidence for the supervisor tests. No real door, person or place. */

import type { ChildEvidence, VisitEvidence } from './evidence';

/** A dosed 2-year-old with the right pack, seen: no flag. */
export function child(over: Partial<ChildEvidence> = {}): ChildEvidence {
  return {
    index: 1,
    status: 'delivered',
    product: 'SPAQ 2',
    packSeen: true,
    ageBand: 'spaq_2',
    ageBandMonths: [12, 59],
    due: 'SPAQ 2',
    given: 'SPAQ 2',
    sick: false,
    fever: false,
    refusalReasonGiven: false,
    referralReason: null,
    ...over,
  };
}

export function evidence(over: Partial<VisitEvidence> = {}): VisitEvidence {
  return {
    visitId: 'visit-0001',
    kind: 'visit',
    stage: 'confirmed',
    workerId: 'worker-1',
    startedAt: '2026-12-23T05:00:00.000Z',
    endedAt: '2026-12-23T05:05:00.000Z',
    minutes: 5,
    lat: 12.9364,
    lng: 77.6191,
    accuracyM: 8,
    doorwayDhash: null,
    photoSha256: [],
    caregiverVoice: 'heard',
    caregiverVoiceSource: 'answers',
    scenarioId: 'normal_delivery',
    hcmOutcome: 'delivered',
    children: [child()],
    sop: [],
    breaches: [],
    skipReason: null,
    skipReasonGiven: null,
    revisit: false,
    hcmHouseholdId: 'hh-0001',
    updatedAt: '2026-12-23T05:05:00.000Z',
    ...over,
  };
}

export function skip(over: Partial<VisitEvidence> = {}): VisitEvidence {
  return evidence({
    kind: 'skip',
    stage: 'skipped',
    startedAt: null,
    minutes: null,
    accuracyM: null,
    caregiverVoice: 'unknown',
    caregiverVoiceSource: 'none',
    scenarioId: null,
    hcmOutcome: 'closed',
    children: [],
    skipReason: 'closed',
    skipReasonGiven: true,
    ...over,
  });
}
