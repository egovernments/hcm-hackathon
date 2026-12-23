/**
 * Two engines at one door (tenant config `brain.verify`).
 *
 * At "Dastak done" two calls start together: FAST answers the worker, and
 * THOROUGH keeps running after the answer has gone out. Its result is kept in
 * memory by visit id and round. At "Dastak confirm" the route waits for it
 * (at most `brain.verifyWaitMs`):
 *
 *  - THOROUGH found a blocking gap FAST missed: confirm is refused with the
 *    fixed line `lines.visit.oneMore` wrapped around that gap's fixed line;
 *  - THOROUGH agrees: the visit is filed, marked "verified";
 *  - THOROUGH failed, timed out or is unknown (a restart): the visit is filed
 *    on FAST's result, marked "unverified" in Dastak's own record.
 *
 * Results held here carry names: they stay in memory, are never logged, and
 * are dropped when the visit is filed or after `KEEP_MS`.
 */

import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseRound, callClaude, type ModelCall, type RoundOutcome } from './analyse';
import type { BrainTenantConfig } from './config';
import { engineFor } from './env';
import { filingBlockers } from './rules';
import { fill } from './wording';

/** How a filed visit stands with the second engine. */
export type Verification = 'verified' | 'unverified';

export type ConfirmCheck =
  | { status: Verification }
  /** Lines for the earphone, first one first. */
  | { status: 'refused'; lines: string[] };

interface Pending {
  round: number;
  startedAt: number;
  /** Never rejects; `usable` false when THOROUGH failed. */
  thorough: Promise<RoundOutcome>;
  /** Set once THOROUGH has answered. */
  settled?: RoundOutcome;
}

const KEEP_MS = 30 * 60 * 1000;
const pending = new Map<string, Pending>();

function sweep(now: number): void {
  for (const [visitId, entry] of pending) {
    if (now - entry.startedAt > KEEP_MS) pending.delete(visitId);
  }
}

/** Forget a visit's second opinion: it was filed, cancelled or replaced. */
export function forgetVerification(visitId: string): void {
  pending.delete(visitId);
}

/** Both engines started together; `fast` settles first in the normal case. */
export interface BothEngines {
  fast: Promise<RoundOutcome>;
  thorough: Promise<RoundOutcome>;
}

/**
 * Start FAST and THOROUGH on the same capture. THOROUGH continues from its own
 * earlier round when it has one, so a gap only it saw stays open until fixed.
 */
export function startBothEngines(
  capture: VisitCapture,
  previous: VisitResult | undefined,
  config: BrainTenantConfig,
  call: ModelCall = callClaude,
  thoroughPrevious: VisitResult | undefined = previous,
): BothEngines {
  const failed = (): RoundOutcome => ({ usable: false });
  return {
    fast: analyseRound(capture, previous, call, engineFor('fast', config)).catch(failed),
    thorough: analyseRound(capture, thoroughPrevious, call, engineFor('thorough', config)).catch(
      failed,
    ),
  };
}

/**
 * One round with both engines: FAST's result as soon as it arrives, THOROUGH
 * left running and remembered for confirm. If FAST gave nothing usable, the
 * worker waits for THOROUGH instead of hearing "say Dastak done again".
 */
export async function analyseWithVerify(
  capture: VisitCapture,
  previous: VisitResult | undefined,
  config: BrainTenantConfig,
  call: ModelCall = callClaude,
): Promise<RoundOutcome> {
  const now = Date.now();
  sweep(now);

  const earlier = previous ? pending.get(capture.visitId)?.settled : undefined;
  const thoroughPrevious = earlier?.usable ? earlier.result : previous;
  const both = startBothEngines(capture, previous, config, call, thoroughPrevious);

  const entry: Pending = { round: capture.round, startedAt: now, thorough: both.thorough };
  pending.set(capture.visitId, entry);
  void both.thorough.then((outcome) => {
    entry.settled = outcome;
  });

  const fast = await both.fast;
  if (fast.usable) return fast;
  const thorough = await both.thorough;
  return thorough.usable ? thorough : fast;
}

/** `Must fix: X` -> `X`, by the SOP file's own template. */
function unwrapMustFix(line: string, config: BrainTenantConfig): string {
  const [before = '', after = ''] = config.lines.summary.mustFix.spoken.split('{line}');
  return line.startsWith(before) && line.endsWith(after) && line.length > before.length + after.length
    ? line.slice(before.length, line.length - after.length)
    : line;
}

/** Blocking lines THOROUGH has that the result being confirmed does not. */
export function missedBlockers(
  confirmed: VisitResult,
  thorough: VisitResult,
  config: BrainTenantConfig,
): string[] {
  const known = new Set(filingBlockers(confirmed, config));
  return filingBlockers(thorough, config).filter((line) => !known.has(line));
}

/**
 * The second opinion on a result about to be filed. Waits for THOROUGH up to
 * `brain.verifyWaitMs`; never throws.
 */
export async function verifyBeforeFiling(
  visitId: string,
  result: VisitResult,
  config: BrainTenantConfig,
): Promise<ConfirmCheck> {
  const entry = pending.get(visitId);
  if (!entry) return { status: 'unverified' };

  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), config.brain.verifyWaitMs);
  });
  const outcome = await Promise.race([entry.thorough, timedOut]);
  clearTimeout(timer);

  if (!outcome?.usable) return { status: 'unverified' };

  const missed = missedBlockers(result, outcome.result, config);
  if (!missed.length) return { status: 'verified' };
  return {
    status: 'refused',
    lines: missed.map((line) =>
      fill(config.lines.visit.oneMore.spoken, { line: unwrapMustFix(line, config) }),
    ),
  };
}
