/** Synthetic evidence for the supervisor tests. No real door, person or place. */

import type { VisitEvidence } from './evidence';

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
    children: [
      {
        index: 1,
        status: 'delivered',
        product: 'SPAQ 2',
        packSeen: true,
        sick: false,
        fever: false,
        refusalReasonGiven: false,
        referralReason: null,
      },
    ],
    sop: [],
    breaches: [],
    skipReason: null,
    skipReasonGiven: null,
    revisit: false,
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
