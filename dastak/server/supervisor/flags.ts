/**
 * The supervisor's flags: which visits to look at, and why, in plain words.
 *
 * Every check reads its threshold, severity and words from
 * `config/supervisor-flags.json`. A visit that was analysed and never filed
 * (the worker said "dastak cancel") is neither flagged nor compared against.
 */

import { fillWords, localDay, localTime, type FlagCode, type Severity, type SupervisorConfig } from './config';
import type { VisitEvidence } from './evidence';
import { hamming } from './evidence';
import { distanceM } from './geo';
import { timeOf } from './store';

export interface Flag {
  code: FlagCode;
  severity: Severity;
  /** What the supervisor reads. */
  words: string;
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

/** "child 2" counts from one for people, though the index counts from zero. */
function childLabel(index: number): string {
  return `#${index + 1}`;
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
    if (rule.enabled) flags.push({ code, severity: rule.severity, words: fillWords(rule.words, values) });
  };

  if (visit.kind === 'visit' && visit.minutes !== null && visit.minutes < rules.short_visit.minMinutes!) {
    add('short_visit', { minutes: visit.minutes, minMinutes: rules.short_visit.minMinutes! });
  }

  if (visit.accuracyM !== null && visit.accuracyM > rules.poor_gps.maxAccuracyM!) {
    add('poor_gps', { accuracyM: Math.round(visit.accuracyM), maxAccuracyM: rules.poor_gps.maxAccuracyM! });
  }

  if (visit.kind === 'visit' && visit.caregiverVoice === 'not_heard') add('no_caregiver_voice');

  for (const child of visit.children) {
    if (child.status === 'delivered' && !child.packSeen) add('no_pack_seen', { child: childLabel(child.index) });
    if (child.status === 'refused' && !child.refusalReasonGiven) {
      add('refusal_no_reason', { child: childLabel(child.index) });
    }
  }

  if (visit.breaches.includes('sick child dosed')) {
    const sick = visit.children.filter((c) => c.status === 'delivered' && (c.sick || c.fever));
    add('sick_child_dosed', { child: sick.map((c) => childLabel(c.index)).join(', ') || '' });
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

  // Critical first, then in the order the file lists the rules.
  return flags.sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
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
