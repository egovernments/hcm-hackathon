/**
 * The visit brain: analyseVisit(capture, previous?) -> VisitResult.
 *
 * One Claude call per round. The model reads the transcript (and frames),
 * decides which SOP scenario the door was, checks the conversation against
 * that scenario's SOP, and proposes the result; deterministic rules in
 * rules.ts then enforce every promise about gaps, round-2 merging and
 * allClear. Invalid model output is retried once, then a safe "say Dastak
 * complete again" result is returned - this function never throws for a
 * model problem.
 *
 * ANTHROPIC_API_KEY is read in env.ts and nowhere else. A missing key throws
 * here (misconfiguration is for the operator, not the earphone).
 */

import type { VisitCapture, VisitResult } from '../../contracts';
import { analyseVisitWithModel } from './analyse';
import { loadBrainConfig, type SpokenLines } from './config';
import * as rules from './rules';

export { analyseLogDetail } from './log';

/** The brain's filing rule, for the confirm route: any line means do not write. */
/** The fixed wording in the tenant's SOP file (`lines`). */
export function spokenLines(): SpokenLines {
  return loadBrainConfig().lines;
}

export function filingBlockers(result: VisitResult): string[] {
  return rules.filingBlockers(result, loadBrainConfig());
}

export async function analyseVisit(
  capture: VisitCapture,
  previous?: VisitResult,
  /** Reminder lines already read at this door, from every round. */
  remindersHeard: readonly string[] = [],
): Promise<VisitResult> {
  return analyseVisitWithModel(capture, previous, undefined, remindersHeard);
}
