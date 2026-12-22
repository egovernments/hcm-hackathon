/**
 * The visit brain: analyseVisit(capture, previous?) -> VisitResult.
 *
 * Claude reads the transcript and frames, decides which SOP scenario the door
 * was, checks the conversation against that scenario's SOP, and returns
 * HCM-ready records plus the spoken gaps for the earphone.
 *
 * STATUS: stub. Returns a fixed, valid VisitResult so the rest of Dastak can
 * integrate against the real signature today. The Claude call lands behind
 * this same export; callers never change.
 */

import type { VisitCapture, VisitResult } from '../../contracts';

export async function analyseVisit(
  capture: VisitCapture,
  previous?: VisitResult,
): Promise<VisitResult> {
  void previous;

  return {
    household: {
      headName: '',
      memberCount: 0,
      landmark: '',
      boundaryCode: '',
      lat: capture.gps.lat,
      lng: capture.gps.lng,
    },
    individuals: [],
    scenario: { id: 'normal_delivery', confidence: 0 },
    sop: [],
    delivery: [],
    gaps: [
      {
        type: 'evidence',
        blocking: true,
        priority: 1,
        spoken: 'Could not process this visit yet, please say Dastak complete again.',
      },
    ],
    hcmOutcome: 'delivered',
    allClear: false,
    summarySpoken: 'Visit recorded, processing is not available yet.',
  };
}
