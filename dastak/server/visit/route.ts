/**
 * The three calls the phone makes at a door.
 *
 *   POST /api/visit/analyse   transcript + frames  → VisitResult (the brain)
 *   POST /api/visit/confirm   capture + result     → HCM records + Dastak's own
 *   POST /api/visit/skip      SkipRecord           → closed household + Dastak's own
 *
 * `analyse` is a proposal and writes nothing. `confirm` is the only call that
 * writes, and it happens after the worker has said "dastak confirm" — which is
 * why it is a separate call rather than the tail of `analyse`.
 *
 * Validation here is strict in a way the duplicate check deliberately is not.
 * A malformed duplicate check still has a useful answer ("go ahead"); a
 * malformed confirm does not, and writing a half-understood household into a
 * live campaign is worse than telling the phone to try again.
 *
 * **Nothing in this file logs a frame, a transcript or a credential.** Frames
 * carry real faces, transcripts carry real names, and a request dump would put
 * both in the log.
 */

import type { Request, Response } from 'express';

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import {
  analyseLogDetail,
  analyseVisit,
  checkBeforeFiling,
  filingBlockers,
  forgetVerification,
  spokenLines,
} from '../brain';
import { fill } from '../brain/wording';
import { saveVisit, skipRecord, visitRecord } from '../db/visits';
import { getHcmClient, HcmError } from '../hcm';
import type { SkipReceipt, VisitReceipt } from '../hcm';

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function asRecord(body: unknown): Record<string, unknown> | null {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * A `VisitCapture` from the wire.
 *
 * `transcript` is the one field that cannot be defaulted: with no transcript
 * there is no door, and the brain would invent one. Everything else has a
 * sensible empty value — a phone with no GPS fix must still be able to file.
 */
function parseCapture(raw: unknown): { capture: VisitCapture } | { error: string } {
  const body = asRecord(raw);
  if (!body) return { error: 'body must be a JSON object' };

  const visitId = str(body['visitId']).trim();
  if (!visitId) return { error: 'visitId is required' };
  // The whole clientReferenceId budget is 64 characters and `dastak-` plus a
  // per-child suffix eats some of it. Rejecting here beats a truncated id
  // colliding with another visit's three calls later.
  if (visitId.length > 48) return { error: 'visitId must be 48 characters or fewer' };

  const transcript = str(body['transcript']);
  if (!transcript.trim()) return { error: 'transcript is required' };

  const gps = asRecord(body['gps']) ?? {};
  const frames = Array.isArray(body['frames'])
    ? (body['frames'] as unknown[]).filter((frame): frame is string => typeof frame === 'string')
    : [];

  return {
    capture: {
      visitId,
      workerId: str(body['workerId']),
      startedAt: str(body['startedAt']) || new Date().toISOString(),
      endedAt: str(body['endedAt']) || new Date().toISOString(),
      gps: {
        lat: num(gps['lat']) ?? 0,
        lng: num(gps['lng']) ?? 0,
        accuracyM: num(gps['accuracyM']) ?? 0,
      },
      doorwayFrame: str(body['doorwayFrame']),
      frames,
      transcript,
      round: num(body['round']) ?? 1,
      ...(str(body['householdId']) ? { householdId: str(body['householdId']).slice(0, 64) } : {}),
    },
  };
}

/**
 * A `VisitResult` from the wire.
 *
 * The phone sends back the result the brain gave it, unchanged — the worker
 * confirmed *that* door, not a reinterpretation of it. So this checks the
 * shape rather than re-deriving anything: a result the phone edited would be
 * a different visit, and there is no voice path that edits one.
 */
function parseResult(raw: unknown): { result: VisitResult } | { error: string } {
  const body = asRecord(raw);
  if (!body) return { error: 'result must be a JSON object' };

  const household = asRecord(body['household']);
  if (!household) return { error: 'result.household is required' };
  if (num(household['memberCount']) === null) {
    return { error: 'result.household.memberCount is required (HCM: @NotNull)' };
  }
  if (num(household['lat']) === null || num(household['lng']) === null) {
    return { error: 'result.household.lat and lng are required' };
  }
  if (!Array.isArray(body['individuals'])) return { error: 'result.individuals is required' };
  if (!Array.isArray(body['delivery'])) return { error: 'result.delivery is required' };

  const individuals = body['individuals'] as unknown[];
  for (const line of body['delivery'] as unknown[]) {
    const index = num(asRecord(line)?.['individualIndex']);
    if (index === null || index < 0 || index >= individuals.length) {
      // A delivery line pointing at nobody would write a beneficiary for a
      // child the household does not contain.
      return {
        error: `every delivery line needs an individualIndex within 0..${individuals.length - 1}`,
      };
    }
  }

  return { result: body as unknown as VisitResult };
}

/** A `SkipRecord` from the wire. */
function parseSkip(raw: unknown): { skip: SkipRecord } | { error: string } {
  const body = asRecord(raw);
  if (!body) return { error: 'body must be a JSON object' };

  const visitId = str(body['visitId']).trim();
  if (!visitId) return { error: 'visitId is required' };
  if (visitId.length > 48) return { error: 'visitId must be 48 characters or fewer' };

  const lat = num(body['lat']);
  const lng = num(body['lng']);
  if (lat === null || lng === null) return { error: 'lat and lng are required' };

  const reason = str(body['reason']);
  if (reason !== 'closed' && reason !== 'refused') {
    return { error: 'reason must be "closed" or "refused"' };
  }

  return {
    skip: {
      visitId,
      lat,
      lng,
      doorwayFrame: str(body['doorwayFrame']),
      reason,
      spokenReason: str(body['spokenReason']),
      headName: str(body['headName']),
      hcmOutcome: 'closed',
    },
  };
}

/**
 * Why this door may not be filed yet, as lines for the earphone. Empty means
 * it may.
 *
 * Checked on `confirm` only: a `previous` result sent to `analyse` is expected
 * to have gaps.
 */
function openBlockers(result: VisitResult): string[] {
  // Open blocking gaps and more members than names: the brain's own rule.
  const blockers = filingBlockers(result);

  // Not left to the brain alone: there is a delivery line per child under five,
  // and without an age there is no SPAQ band.
  for (const line of result.delivery) {
    const child = asRecord(result.individuals[line.individualIndex]);
    if (num(child?.['age']) === null) {
      const name = str(child?.['name']) || 'the child';
      blockers.push(fill(spokenLines().visit.askAge.spoken, { child: name }));
    }
  }

  if (!blockers.length && (result.allClear !== true || !Array.isArray(result.gaps))) {
    blockers.push(spokenLines().visit.notClear.spoken);
  }
  return blockers;
}

// ---------------------------------------------------------------------------
// What came back, flattened for the phone
// ---------------------------------------------------------------------------

/** Every record a visit left behind, keyed by `clientReferenceId`. */
function refsFromVisit(receipt: VisitReceipt): Record<string, string> {
  const refs: Record<string, string> = {};
  if (receipt.household) refs[receipt.household.clientReferenceId] = receipt.household.id;
  for (const individual of receipt.individuals) refs[individual.clientReferenceId] = individual.id;
  for (const member of receipt.members) refs[member.clientReferenceId] = member.id;
  for (const child of receipt.children) {
    if (child.beneficiary) refs[child.beneficiary.clientReferenceId] = child.beneficiary.id;
    if (child.task) refs[child.task.clientReferenceId] = child.task.id;
    if (child.referral) refs[child.referral.clientReferenceId] = child.referral.id;
  }
  return refs;
}

function refsFromSkip(receipt: SkipReceipt): Record<string, string> {
  const refs: Record<string, string> = {};
  for (const record of [receipt.household, receipt.head, receipt.member, receipt.beneficiary]) {
    if (record) refs[record.clientReferenceId] = record.id;
  }
  if (receipt.task) refs[receipt.task.clientReferenceId] = receipt.task.id;
  return refs;
}

/** Safe to log and safe to read out: no names, no frames, no transcript. */
function summarise(receipt: VisitReceipt): string {
  const byStatus = new Map<string, number>();
  for (const child of receipt.children) {
    byStatus.set(child.status, (byStatus.get(child.status) ?? 0) + 1);
  }
  const children = [...byStatus].map(([status, count]) => `${count} ${status}`).join(', ');
  return (
    `${receipt.individuals.length} individuals, ` +
    `${receipt.children.length} children${children ? ` (${children})` : ''}`
  );
}

// ---------------------------------------------------------------------------
// When HCM cannot be written
// ---------------------------------------------------------------------------

/** All the phone is told: these routes are public and the text is read aloud. */
const HCM_SAVE_FAILED = "Couldn't save to HCM. Trying again.";

/**
 * What the server log says about a failed write. With an HTTP status, the
 * error's message quotes HCM's response body, so only the step, status and code
 * are kept. Without one, the message is our own: a timeout, a refused
 * connection, a missing setting.
 */
function logDetail(err: unknown): string {
  if (!(err instanceof HcmError)) return String(err);
  if (err.httpStatus === undefined) return err.message;
  return `${err.step}: HTTP ${err.httpStatus}${err.code ? ` ${err.code}` : ''}`;
}

// ---------------------------------------------------------------------------
// POST /api/visit/analyse
// ---------------------------------------------------------------------------

/**
 * Said when the analysis fails: `lines.visit.analyseFailed` in the SOP file.
 * That failure is usually a config that will not load, so when the SOP file
 * cannot be read either, this one fixed line is the last resort.
 */
function analyseFailedLine(): string {
  try {
    return spokenLines().visit.analyseFailed.spoken;
  } catch {
    return "Couldn't check the visit. Say Dastak done again.";
  }
}


/**
 * Hand the door to the brain. Writes nothing, anywhere.
 *
 * `previous` carries the result of an earlier round at the same door, so a
 * second "dastak done" after the worker filled a gap merges rather than
 * starts over.
 */
export async function analyseVisitHandler(req: Request, res: Response): Promise<void> {
  const parsed = parseCapture(req.body);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const previousRaw = asRecord(req.body)?.['previous'];
  const previous = previousRaw ? parseResult(previousRaw) : undefined;
  if (previous && 'error' in previous) {
    res.status(400).json({ error: `previous: ${previous.error}` });
    return;
  }

  try {
    const result = await analyseVisit(
      parsed.capture,
      previous && 'result' in previous ? previous.result : undefined,
    );
    res.status(200).json(result);
  } catch (err) {
    // The brain answers model failures itself with a safe result, so reaching
    // here means operator misconfiguration or a bug, not a bad door.
    const { visitId } = parsed.capture;
    console.error(`visit ${visitId} could not be analysed:`, analyseLogDetail(err));
    const failed = analyseFailedLine();
    res.status(502).json({ visitId, error: failed, spoken: failed });
  }
}

// ---------------------------------------------------------------------------
// POST /api/visit/confirm
// ---------------------------------------------------------------------------

/**
 * File a confirmed visit: HCM first, then Dastak's own record.
 *
 * **In that order, and the order is the decision.** HCM is what the campaign
 * is counted from and what another team's service can read; Dastak's store is
 * a local file that a redeploy wipes. If only one of the two can be written,
 * it has to be HCM — so the HCM write is awaited and its failure is a 502,
 * while a failed local save is reported in the body and does not stop the
 * visit from being filed.
 */
export async function confirmVisitHandler(req: Request, res: Response): Promise<void> {
  const body = asRecord(req.body);
  const parsedCapture = parseCapture(body?.['capture'] ?? body);
  if ('error' in parsedCapture) {
    res.status(400).json({ error: `capture: ${parsedCapture.error}` });
    return;
  }

  const parsedResult = parseResult(body?.['result']);
  if ('error' in parsedResult) {
    res.status(400).json({ error: parsedResult.error });
    return;
  }

  const { capture } = parsedCapture;
  const { result } = parsedResult;

  const blockers = openBlockers(result);
  if (blockers.length) {
    // The count only: the lines can name a child.
    console.log(`visit ${capture.visitId} not filed: ${blockers.length} blocking gap(s) open`);
    res.status(422).json({
      visitId: capture.visitId,
      error: 'visit not filed: a blocking gap is still open',
      spoken: blockers[0],
      blockers,
    });
    return;
  }

  // With two engines, the thorough check has the last word before anything is
  // written: a blocking gap the fast answer missed refuses the confirm like
  // any other, and the phone reads the line out.
  const check = await checkBeforeFiling(capture.visitId, result);
  if (check.status === 'refused') {
    console.log(
      `visit ${capture.visitId} not filed: thorough check found ${check.lines.length} more blocking gap(s)`,
    );
    res.status(422).json({
      visitId: capture.visitId,
      error: 'visit not filed: the thorough check found a blocking gap',
      spoken: check.lines[0],
      blockers: check.lines,
    });
    return;
  }

  let receipt: VisitReceipt;
  try {
    receipt = await getHcmClient().writeVisit(capture, result);
  } catch (err) {
    console.error(`visit ${capture.visitId} could not be filed to HCM:`, logDetail(err));
    res
      .status(502)
      .json({ visitId: capture.visitId, error: HCM_SAVE_FAILED, spoken: HCM_SAVE_FAILED });
    return;
  }

  const refs = refsFromVisit(receipt);
  const verification = check.status === 'off' ? null : check.status;
  const stored = saveVisit(visitRecord(capture, result, refs, verification));
  forgetVerification(capture.visitId);

  console.log(
    `visit ${capture.visitId} filed: ${summarise(receipt)}` +
      (verification ? `, ${verification}` : ''),
  );

  res.status(200).json({
    visitId: capture.visitId,
    household: receipt.household,
    individuals: receipt.individuals,
    members: receipt.members,
    children: receipt.children,
    notes: receipt.notes,
    /**
     * False means the refusal reasons, recipient names and SOP check for this
     * door were NOT kept. The phone is told rather than reassured: it is the
     * only signal that Dastak's own record is unavailable.
     */
    dastakRecordSaved: stored,
    /** "verified" or "unverified" with two engines, null with one. */
    verification,
  });
}

// ---------------------------------------------------------------------------
// POST /api/visit/skip
// ---------------------------------------------------------------------------

/** File a skipped door as a closed household, then keep the reason locally. */
export async function skipVisitHandler(req: Request, res: Response): Promise<void> {
  const parsed = parseSkip(req.body);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const { skip } = parsed;

  let receipt: SkipReceipt;
  try {
    receipt = await getHcmClient().writeSkip(skip);
  } catch (err) {
    console.error(`skip ${skip.visitId} could not be filed to HCM:`, logDetail(err));
    res.status(502).json({ visitId: skip.visitId, error: HCM_SAVE_FAILED, spoken: HCM_SAVE_FAILED });
    return;
  }

  const stored = saveVisit(skipRecord(skip, refsFromSkip(receipt)));

  console.log(`skip ${skip.visitId} filed as a closed household`);

  res.status(200).json({
    visitId: skip.visitId,
    household: receipt.household,
    head: receipt.head,
    member: receipt.member,
    beneficiary: receipt.beneficiary,
    task: receipt.task,
    notes: receipt.notes,
    dastakRecordSaved: stored,
  });
}
