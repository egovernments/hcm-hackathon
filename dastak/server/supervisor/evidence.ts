/**
 * The evidence a supervisor checks a visit against: hashes and facts, never a
 * picture or a sound.
 *
 * Programme rule: no photo, video or audio is stored. A photo leaves behind
 * two hashes and nothing else:
 *
 * - **SHA-256** of each photo the phone sent: proves *this exact photo* again.
 * - **dHash** of the doorway photo: a 64-bit perceptual hash that stays close
 *   when the same door is photographed twice, so a reused photo or a door
 *   passed off as two households shows up. It cannot be turned back into an
 *   image.
 *
 * No names are kept here either: a child is an index into the visit's own
 * list with its age band (not its age), a refusal is "a reason was given",
 * not the reason, and an SOP check is a step id, not the wording.
 */

import { createHash } from 'node:crypto';

import sharp from 'sharp';

import type { SkipRecord, SopCheck, VisitCapture, VisitResult } from '../../contracts';
import { SICK_CHILD_DOSED, sickChildrenDosed } from '../brain/breach';
import { bandFor, campaignFacts, productFor, productNamed, type CampaignFacts } from './campaign';

/** One child under five, without the name. */
export interface ChildEvidence {
  /** Index into the visit's individuals. */
  index: number;
  status: string;
  /** Product due for the child's age band, as the brain reported it. */
  product: string | null;
  /** The brain heard or saw the pack handed over (`DeliveryLine.packGiven`). */
  packSeen: boolean;
  /** `campaign.ageBands[].id` for the child's age; null when the age is unknown or out of every band. */
  ageBand: string | null;
  /** That band's months, so the page can say "3-11 months" without the tenant file. */
  ageBandMonths: [number, number] | null;
  /** The product configured for that band. */
  due: string | null;
  /** The product the pack that was handed over names, when it names one exactly. */
  given: string | null;
  sick: boolean;
  fever: boolean;
  /** For a refusal: whether the caregiver's reason was recorded. Never the reason. */
  refusalReasonGiven: boolean;
  referralReason: string | null;
}

/**
 * `heard`/`not_heard` from speaker labels when the transcript has them,
 * otherwise from the family's answers in the result. `unknown` when neither
 * can tell, for example a household with no child under five.
 */
export type CaregiverVoice = 'heard' | 'not_heard' | 'unknown';

/** One SOP step and how the brain judged it. The id, never the wording. */
export interface SopStepEvidence {
  id: string;
  status: SopCheck['status'];
}

export interface VisitEvidence {
  visitId: string;
  kind: 'visit' | 'skip';
  /** `analysed` was proposed and never filed; only the other two are flagged. */
  stage: 'analysed' | 'confirmed' | 'skipped';
  workerId: string;
  startedAt: string | null;
  endedAt: string | null;
  /** Rounded to one decimal. Null when either end is unknown. */
  minutes: number | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  /** 16 hex characters, or null with no readable doorway photo. */
  doorwayDhash: string | null;
  photoSha256: string[];
  caregiverVoice: CaregiverVoice;
  caregiverVoiceSource: 'speakers' | 'answers' | 'none';
  scenarioId: string | null;
  hcmOutcome: string | null;
  children: ChildEvidence[];
  /** The brain's SOP check, as step ids. Lines it reports that match no step are dropped. */
  sop: SopStepEvidence[];
  breaches: string[];
  /** `closed` or `refused` for a skip. */
  skipReason: string | null;
  /** For a skip: the worker said why. Never the words themselves. */
  skipReasonGiven: boolean | null;
  /** A revisit adds to a recorded household, so the same door is expected. */
  revisit: boolean;
  /** HCM's id for the household, once confirm or skip has filed it. A record id, not personal data. */
  hcmHouseholdId: string | null;
  /** ISO 8601, when this record was last written. */
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Hashes
// ---------------------------------------------------------------------------

export function sha256(base64: string): string {
  return createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex');
}

/**
 * Difference hash: shrink to 9x8 grey, compare each pixel with its right-hand
 * neighbour. Null when the bytes are not an image sharp can read.
 */
export async function dHash(base64: string): Promise<string | null> {
  if (!base64) return null;
  try {
    const pixels = await sharp(Buffer.from(base64, 'base64'))
      .grayscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer();
    let bits = 0n;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const left = pixels[row * 9 + col]!;
        const right = pixels[row * 9 + col + 1]!;
        bits = (bits << 1n) | (left > right ? 1n : 0n);
      }
    }
    return bits.toString(16).padStart(16, '0');
  } catch {
    return null;
  }
}

/** Bits that differ between two dHashes. */
export function hamming(a: string, b: string): number {
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (diff) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Caregiver's voice
// ---------------------------------------------------------------------------

/** `Speaker 1:`, `speaker_0:`, `[S2]:`, `SPEAKER_01:` at the start of a line. */
const SPEAKER_LABEL = /^\s*\[?\s*(speaker[\s_-]*\w+|s\d+)\s*\]?\s*:/gim;

/** Distinct speaker labels in a transcript; empty when it has none. */
export function speakersIn(transcript: string): Set<string> {
  const labels = new Set<string>();
  for (const match of transcript.matchAll(SPEAKER_LABEL)) {
    labels.add(match[1]!.toLowerCase().replace(/[\s_-]/g, ''));
  }
  return labels;
}

/**
 * Was anyone other than the worker heard?
 *
 * With speaker separation, two or more voices means yes. Without it, the
 * family's answers stand in: an eligibility answer or a refusal reason can
 * only have come from the caregiver. The brain's prompt and schema are not
 * changed for this.
 */
export function caregiverVoice(
  transcript: string,
  result: Pick<VisitResult, 'eligibility' | 'delivery'> | null,
): { voice: CaregiverVoice; source: VisitEvidence['caregiverVoiceSource'] } {
  const speakers = speakersIn(transcript);
  if (speakers.size > 0) {
    return { voice: speakers.size >= 2 ? 'heard' : 'not_heard', source: 'speakers' };
  }
  if (!result || !Array.isArray(result.delivery) || result.delivery.length === 0) {
    return { voice: 'unknown', source: 'none' };
  }
  const eligibility = Array.isArray(result.eligibility) ? result.eligibility : [];
  const answered =
    eligibility.some((e) => e && (e.sick !== null || e.fever !== null || e.spaqRecently !== null)) ||
    result.delivery.some((line) => Boolean(line?.refusalReason?.trim()));
  return { voice: answered ? 'heard' : 'not_heard', source: 'answers' };
}

// ---------------------------------------------------------------------------
// Building the record
// ---------------------------------------------------------------------------

export function minutesBetween(startedAt: string | null, endedAt: string | null): number | null {
  if (!startedAt || !endedAt) return null;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 6000) / 10;
}

export function childrenOf(result: VisitResult, facts: CampaignFacts = campaignFacts()): ChildEvidence[] {
  const eligibility = Array.isArray(result.eligibility) ? result.eligibility : [];
  const individuals = Array.isArray(result.individuals) ? result.individuals : [];
  return (Array.isArray(result.delivery) ? result.delivery : []).map((line) => {
    const heard = eligibility.filter((e) => e?.individualIndex === line.individualIndex);
    const band = bandFor(individuals[line.individualIndex]?.age, facts);
    return {
      index: line.individualIndex,
      status: line.status,
      product: line.product || null,
      packSeen: Boolean(line.packGiven?.trim()),
      ageBand: band?.id ?? null,
      ageBandMonths: band ? [band.minAgeMonths, band.maxAgeMonths] : null,
      due: productFor(band, facts),
      given: productNamed(line.packGiven, facts),
      sick: heard.some((e) => e.sick === true),
      fever: heard.some((e) => e.fever === true),
      refusalReasonGiven: Boolean(line.refusalReason?.trim()),
      referralReason: line.referralReason ?? null,
    };
  });
}

/** The SOP check as step ids, matched by the line the brain copied from the SOP file. */
export function sopSteps(result: VisitResult, facts: CampaignFacts = campaignFacts()): SopStepEvidence[] {
  return (Array.isArray(result.sop) ? result.sop : []).flatMap((check) => {
    const id = facts.stepIds.get(check?.item);
    return id ? [{ id, status: check.status }] : [];
  });
}

function breachesOf(result: VisitResult): string[] {
  return sickChildrenDosed(result).length ? [SICK_CHILD_DOSED] : [];
}

/** Hashes of every photo in a capture. Empty when the phone sent none. */
export async function photoHashes(
  doorwayFrame: string,
  frames: string[],
): Promise<{ doorwayDhash: string | null; photoSha256: string[] }> {
  const photos = [doorwayFrame, ...frames].filter(Boolean);
  return { doorwayDhash: await dHash(doorwayFrame), photoSha256: photos.map(sha256) };
}

/** Evidence from one analyse or confirm call. Photos are hashed, then dropped. */
export async function visitEvidence(
  stage: 'analysed' | 'confirmed',
  capture: VisitCapture,
  result: VisitResult,
  now: Date = new Date(),
  facts: CampaignFacts = campaignFacts(),
): Promise<VisitEvidence> {
  const gpsKnown = capture.gps.lat !== 0 || capture.gps.lng !== 0;
  const { voice, source } = caregiverVoice(capture.transcript, result);
  return {
    visitId: capture.visitId,
    kind: 'visit',
    stage,
    workerId: capture.workerId,
    startedAt: capture.startedAt || null,
    endedAt: capture.endedAt || null,
    minutes: minutesBetween(capture.startedAt, capture.endedAt),
    lat: gpsKnown ? capture.gps.lat : null,
    lng: gpsKnown ? capture.gps.lng : null,
    // The phone sends 0 when it has no reading; 0 m is not a real accuracy.
    accuracyM: gpsKnown && capture.gps.accuracyM > 0 ? capture.gps.accuracyM : null,
    ...(await photoHashes(capture.doorwayFrame, capture.frames)),
    caregiverVoice: voice,
    caregiverVoiceSource: source,
    scenarioId: result.scenario?.id ?? null,
    hcmOutcome: result.hcmOutcome ?? null,
    children: childrenOf(result, facts),
    sop: sopSteps(result, facts),
    breaches: breachesOf(result),
    skipReason: null,
    skipReasonGiven: null,
    revisit: Boolean(capture.householdId),
    hcmHouseholdId: null,
    updatedAt: now.toISOString(),
  };
}

/** Evidence from a skip. A skip carries no times or accuracy, so those come from an earlier analyse, if any. */
export async function skipEvidence(skip: SkipRecord, now: Date = new Date()): Promise<VisitEvidence> {
  return {
    visitId: skip.visitId,
    kind: 'skip',
    stage: 'skipped',
    workerId: skip.workerId ?? '',
    startedAt: null,
    endedAt: now.toISOString(),
    minutes: null,
    lat: skip.lat,
    lng: skip.lng,
    accuracyM: null,
    ...(await photoHashes(skip.doorwayFrame, [])),
    caregiverVoice: 'unknown',
    caregiverVoiceSource: 'none',
    scenarioId: null,
    hcmOutcome: skip.hcmOutcome,
    children: [],
    sop: [],
    breaches: [],
    skipReason: skip.reason,
    skipReasonGiven: Boolean(skip.spokenReason.trim()),
    revisit: false,
    hcmHouseholdId: null,
    updatedAt: now.toISOString(),
  };
}

/**
 * Fold a new record into what is already kept for the same visit.
 *
 * A visit is analysed one or more times and then confirmed or skipped. Confirm
 * sends no photos, so photo hashes from analyse are kept; the start is the
 * earliest seen and the end the latest; the newest result wins for the facts.
 */
export function mergeEvidence(older: VisitEvidence | null, newer: VisitEvidence): VisitEvidence {
  if (!older) return newer;
  const startedAt = earliest(older.startedAt, newer.startedAt);
  const endedAt = newer.kind === 'skip' ? newer.endedAt : latest(older.endedAt, newer.endedAt);
  return {
    ...newer,
    workerId: newer.workerId || older.workerId,
    startedAt,
    endedAt,
    minutes: minutesBetween(startedAt, endedAt),
    lat: newer.lat ?? older.lat,
    lng: newer.lng ?? older.lng,
    accuracyM: newer.accuracyM ?? older.accuracyM,
    doorwayDhash: newer.doorwayDhash ?? older.doorwayDhash,
    photoSha256: [...new Set([...older.photoSha256, ...newer.photoSha256])],
    caregiverVoice:
      newer.caregiverVoice === 'unknown' ? older.caregiverVoice : newer.caregiverVoice,
    caregiverVoiceSource:
      newer.caregiverVoice === 'unknown' ? older.caregiverVoiceSource : newer.caregiverVoiceSource,
    revisit: newer.revisit || older.revisit,
    hcmHouseholdId: newer.hcmHouseholdId ?? older.hcmHouseholdId ?? null,
  };
}

function earliest(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

function latest(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}
