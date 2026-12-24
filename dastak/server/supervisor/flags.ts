/**
 * The supervisor's flags: which visits to look at, and why, in plain words.
 *
 * Every check reads its threshold, severity and words from
 * `config/supervisor-flags.json`. A visit that was analysed and never filed
 * (the worker said "dastak cancel") is neither flagged nor compared against.
 */

import { fillWords, localDay, localTime, type FlagCode, type Severity, type SupervisorConfig } from './config';
import type { ChildEvidence, VisitEvidence } from './evidence';
import { hamming } from './evidence';
import { distanceM } from './geo';
import { timeOf } from './store';

/** One problem, in four plain parts. */
export interface Flag {
  code: FlagCode;
  severity: Severity;
  /** What happened. */
  words: string;
  /** Why it matters. */
  why: string;
  /** What to do during the day. */
  now: string;
  /** What to do if it is not sorted today. */
  later: string;
}

export interface FlaggedVisit {
  evidence: VisitEvidence;
  flags: Flag[];
  /** True when any flag is critical. */
  critical: boolean;
}

/** Filed visits and skips: the only ones a supervisor is asked about. */
export function isFiled(evidence: VisitEvidence): boolean {
  return evidence.stage === 'confirmed' || evidence.stage === 'skipped';
}

/** First eight characters: enough to tell visits apart on one page. */
export function shortId(visitId: string): string {
  return visitId.slice(0, 8);
}

/**
 * A child's place among the visit's children, counted from one, and how many
 * children there are: the only child of a three-person household is 1 of 1,
 * not 3. Ordered as in the household, so the numbers stay put across views.
 */
export function childPlace(child: ChildEvidence, children: readonly ChildEvidence[]): { number: number; of: number } {
  const order = [...new Set([...children.map((c) => c.index), child.index])].sort((a, b) => a - b);
  return { number: order.indexOf(child.index) + 1, of: order.length };
}

/** "3-11 months", from the band: the evidence keeps the band, not the age. */
export function ageText(child: ChildEvidence): string {
  return child.ageBandMonths ? `${child.ageBandMonths[0]}-${child.ageBandMonths[1]} months` : 'age not recorded';
}

/** "1 of 2" and "12-59 months", for `{child}` and `{age}` in a flag's words. */
function childValues(child: ChildEvidence, children: readonly ChildEvidence[]): Record<string, string> {
  const { number, of } = childPlace(child, children);
  return { child: `${number} of ${of}`, age: ageText(child) };
}

/**
 * Every flag for one visit.
 *
 * `others` are the visits it is compared with for a reused doorway or two
 * doors too close: pass the whole look-back window, the visit itself included
 * or not.
 */
export function flagsFor(
  visit: VisitEvidence,
  others: VisitEvidence[],
  config: SupervisorConfig,
): Flag[] {
  if (!isFiled(visit)) return [];
  const { rules, timezone } = config;
  const flags: Flag[] = [];
  const add = (code: FlagCode, values: Record<string, string | number> = {}) => {
    const rule = rules[code];
    if (!rule.enabled) return;
    const fill = (text: string) => fillWords(text, values);
    const flag = { code, severity: rule.severity, words: fill(rule.words), why: fill(rule.why), now: fill(rule.now), later: fill(rule.later) };
    if (!flags.some((f) => f.code === code && f.words === flag.words)) flags.push(flag);
  };
  const dosed = visit.children.filter((c) => c.status === 'delivered');
  const doseShown = doseEvidence(visit, rules.no_pack_seen.evidenceSteps ?? []);

  if (visit.kind === 'visit' && visit.minutes !== null && visit.minutes < rules.short_visit.minMinutes!) {
    add('short_visit', { minutes: visit.minutes, minMinutes: rules.short_visit.minMinutes! });
  }

  if (visit.accuracyM !== null && visit.accuracyM > rules.poor_gps.maxAccuracyM!) {
    add('poor_gps', { accuracyM: Math.round(visit.accuracyM), maxAccuracyM: rules.poor_gps.maxAccuracyM! });
  }

  if (visit.kind === 'visit' && visit.caregiverVoice === 'not_heard') add('no_caregiver_voice');

  if (visit.breaches.includes('sick child dosed')) {
    for (const child of dosed.filter((c) => c.sick || c.fever)) add('sick_child_dosed', childValues(child, visit.children));
  }

  for (const child of dosed) {
    // Only when both sides are known: a pack the brain could not name is not a wrong pack.
    if (child.given && child.due && child.given !== child.due) {
      add('wrong_pack', { ...childValues(child, visit.children), given: child.given, due: child.due });
    }
    if (!child.packSeen && !doseShown) add('no_pack_seen', childValues(child, visit.children));
  }

  if (visit.children.some((c) => c.status === 'refused' && !c.refusalReasonGiven)) add('refusal_no_reason');

  // The key messages are about the dose, so they count only where a child was dosed.
  const keyMessages = rules.key_message_missed.messages ?? {};
  const missed = dosed.length
    ? (visit.sop ?? []).filter((step) => step.status === 'missed' && step.id in keyMessages)
    : [];
  if (missed.length) {
    add('key_message_missed', { messages: [...new Set(missed.map((step) => keyMessages[step.id]!))].join('; ') });
  }

  if (visit.kind === 'skip' && visit.skipReasonGiven === false) add('skip_no_reason');

  const comparable = others.filter((o) => o.visitId !== visit.visitId && isFiled(o) && !o.revisit);
  if (!visit.revisit) {
    if (visit.doorwayDhash) {
      const lookbackMs = rules.doorway_reused.lookbackDays! * 86_400_000;
      const match = comparable.find(
        (o) =>
          o.doorwayDhash &&
          Math.abs(Date.parse(timeOf(o)) - Date.parse(timeOf(visit))) <= lookbackMs &&
          hamming(o.doorwayDhash, visit.doorwayDhash!) <= rules.doorway_reused.maxHammingDistance!,
      );
      if (match) {
        add('doorway_reused', { otherVisit: shortId(match.visitId), otherTime: whenOf(match, visit, timezone) });
      }
    }

    if (visit.lat !== null && visit.lng !== null) {
      const here = { lat: visit.lat, lng: visit.lng };
      let nearest: { other: VisitEvidence; metres: number } | null = null;
      for (const other of comparable) {
        if (other.lat === null || other.lng === null) continue;
        if (localDayOf(other, timezone) !== localDayOf(visit, timezone)) continue;
        const metres = distanceM(here, { lat: other.lat, lng: other.lng });
        if (metres < rules.visits_too_close.minDistanceM! && (!nearest || metres < nearest.metres)) {
          nearest = { other, metres };
        }
      }
      if (nearest) {
        add('visits_too_close', {
          distanceM: Math.round(nearest.metres),
          otherVisit: shortId(nearest.other.visitId),
          otherTime: whenOf(nearest.other, visit, timezone),
        });
      }
    }
  }

  // Critical first, then in the order checked above (sort is stable).
  return flags.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
}

/**
 * The brain's own evidence that the dose was given: one of `steps` covered
 * (the worker said the dose or the tablets were given) or partial (a clear
 * photo of the pack being handed over). The same evidence the brain needs
 * before it records a child as dosed.
 */
export function doseEvidence(visit: VisitEvidence, steps: readonly string[]): boolean {
  return (visit.sop ?? []).some((step) => steps.includes(step.id) && step.status !== 'missed');
}

function localDayOf(evidence: VisitEvidence, timezone: string): string {
  return localDay(timeOf(evidence), timezone);
}

/** "10:42", or "22 Dec 10:42" when it was another day. */
function whenOf(other: VisitEvidence, visit: VisitEvidence, timezone: string): string {
  const time = localTime(timeOf(other), timezone);
  if (localDayOf(other, timezone) === localDayOf(visit, timezone)) return time;
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, day: 'numeric', month: 'short' }).format(
    new Date(timeOf(other)),
  );
  return `${day} ${time}`;
}

/**
 * The visits on `day` that carry at least one flag, critical first and then
 * newest first. `window` holds the look-back days as well, for comparison.
 */
export function flaggedVisits(
  day: VisitEvidence[],
  window: VisitEvidence[],
  config: SupervisorConfig,
): FlaggedVisit[] {
  return day
    .filter(isFiled)
    .map((evidence) => {
      const flags = flagsFor(evidence, window, config);
      return { evidence, flags, critical: flags.some((f) => f.severity === 'critical') };
    })
    .filter((v) => v.flags.length > 0)
    .sort(
      (a, b) =>
        Number(b.critical) - Number(a.critical) ||
        timeOf(b.evidence).localeCompare(timeOf(a.evidence)),
    );
}
