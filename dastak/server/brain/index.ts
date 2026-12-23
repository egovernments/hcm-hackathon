/**
 * The visit brain: analyseVisit(capture, previous?) -> VisitResult.
 *
 * One Claude call per round - or two started together when the tenant config
 * sets `brain.verify` (verify.ts): a fast one that answers the worker and a
 * thorough one that is checked before the visit is filed. The model reads the transcript (and frames),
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
import { analyseRound, callClaude, requireApiKey } from './analyse';
import { loadBrainConfig, type SpokenLines } from './config';
import { engineFor } from './env';
import * as rules from './rules';
import { analyseWithVerify, verifyBeforeFiling, type Verification } from './verify';

export { forgetVerification } from './verify';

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
): Promise<VisitResult> {
  const config = loadBrainConfig();
  // A missing key is operator misconfiguration, not a model failure: throw
  // rather than quietly answering with the fallback.
  requireApiKey();
  const outcome = config.brain.verify
    ? await analyseWithVerify(capture, previous, config)
    : await analyseRound(capture, previous, callClaude, engineFor('thorough', config));
  return outcome.usable ? outcome.result : rules.safeFallbackResult(capture, config);
}

/**
 * The confirm route's second question, after `filingBlockers`: does the
 * thorough engine agree? "off" when the tenant runs one engine.
 */
export async function checkBeforeFiling(
  visitId: string,
  result: VisitResult,
): Promise<{ status: Verification | 'off' } | { status: 'refused'; lines: string[] }> {
  const config = loadBrainConfig();
  if (!config.brain.verify) return { status: 'off' };
  return verifyBeforeFiling(visitId, result, config);
}
