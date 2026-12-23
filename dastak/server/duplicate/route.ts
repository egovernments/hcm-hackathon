/**
 * `POST /api/duplicate/check`.
 *
 * The only HTTP surface M5 has. Validation is deliberately minimal and
 * forgiving: a malformed body from the phone must still get an answer the
 * worker can act on, not a 400 they will never see.
 */

import type { Request, Response } from 'express';

import type { DuplicateCheckRequest, DuplicateCheckResponse } from '../../contracts';
import { getHcmClient } from '../hcm';
import { errorLogDetail } from '../log-detail';
import { checkDuplicate, duplicateLines } from './index';

/**
 * A could-not-check answer from the SOP file. The route must fail open even
 * when that file will not load, so a broken config falls back to one fixed line.
 */
function fallbackLine(id: 'couldNotCheck' | 'noLocation'): string {
  try {
    return duplicateLines()[id];
  } catch {
    return "Couldn't check for repeats. Go ahead.";
  }
}

/** Nothing here is `@NotNull` on the wire — the phone may have no fix yet. */
function parse(body: unknown): DuplicateCheckRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const { lat, lng, accuracyM, doorwayFrame } = body as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    // A phone that reports no accuracy is treated as a perfect fix rather than
    // an infinitely bad one; the radius widening is a refinement, not a floor.
    accuracyM: typeof accuracyM === 'number' && Number.isFinite(accuracyM) ? accuracyM : 0,
    ...(typeof doorwayFrame === 'string' ? { doorwayFrame } : {}),
  };
}

export async function duplicateCheckHandler(req: Request, res: Response): Promise<void> {
  const parsed = parse(req.body);

  if (!parsed) {
    // 200, not 400. The phone cannot show an error at a door, and "go ahead"
    // is the correct behaviour when the check could not run.
    const answer: DuplicateCheckResponse = {
      status: 'clear',
      spoken: fallbackLine('noLocation'),
    };
    res.status(200).json(answer);
    return;
  }

  try {
    res.status(200).json(await checkDuplicate(parsed, { client: getHcmClient() }));
  } catch (err) {
    console.error('duplicate check failed:', errorLogDetail('duplicate-check', err));
    const answer: DuplicateCheckResponse = {
      status: 'clear',
      spoken: fallbackLine('couldNotCheck'),
    };
    res.status(200).json(answer);
  }
}
