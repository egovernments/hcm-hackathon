/**
 * What the supervisor page shows, built from evidence: the live list, the end
 * of day counts against targets, the revisit list and the coverage map.
 *
 * Pure: everything comes in as arguments, so each view is testable without a
 * database, a clock or Overpass.
 */

import { fillWords, localTime, TARGET_KEYS, type SupervisorConfig, type TargetKey } from './config';
import type { VisitEvidence } from './evidence';
import { flaggedVisits, isFiled, shortId, type Flag, type FlaggedVisit } from './flags';
import type { BuildingFeature, Buildings } from './buildings';
import { distanceM, distanceToRingM, ringCentre, type Point } from './geo';
import { timeOf } from './store';

// ---------------------------------------------------------------------------
// Live view
// ---------------------------------------------------------------------------

export interface LiveItem {
  visitId: string;
  shortId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  /** HH:MM in the configured zone. */
  time: string;
  critical: boolean;
  flags: Flag[];
  /** `tel:` number from config, when one is set for this worker. */
  phone: string | null;
}

export function liveItems(flagged: FlaggedVisit[], config: SupervisorConfig): LiveItem[] {
  return flagged.map(({ evidence, flags, critical }) => ({
    visitId: evidence.visitId,
    shortId: shortId(evidence.visitId),
    kind: evidence.kind,
    workerId: evidence.workerId,
    time: localTime(timeOf(evidence), config.timezone),
    critical,
    flags,
    phone: config.workers[evidence.workerId]?.phone?.trim() || null,
  }));
}

// ---------------------------------------------------------------------------
// Missed buildings
// ---------------------------------------------------------------------------

export interface BuildingStatus {
  feature: BuildingFeature;
  centre: Point;
  /** No visit or skip within `missedRadiusM`. */
  missed: boolean;
  /** Metres to the nearest door of the day, or null with no doors. */
  nearestM: number | null;
}

function pointsOf(evidence: VisitEvidence[]): Point[] {
  return evidence.flatMap((e) => (isFiled(e) && e.lat !== null && e.lng !== null ? [{ lat: e.lat, lng: e.lng }] : []));
}

/** Each building, and whether any of the day's doors is within the radius. */
export function buildingStatus(buildings: Buildings, day: VisitEvidence[], radiusM: number): BuildingStatus[] {
  const doors = pointsOf(day);
  return buildings.features.map((feature) => {
    const ring = feature.geometry.coordinates[0] ?? [];
    const centre = ringCentre(ring);
    let nearestM: number | null = null;
    for (const door of doors) {
      // Cheap first: no building in a ward is 500 m across, so far is far enough.
      const rough = distanceM(door, centre);
      const metres = rough > radiusM + 500 ? rough : distanceToRingM(door, ring);
      nearestM = nearestM === null ? metres : Math.min(nearestM, metres);
    }
    return { feature, centre, missed: nearestM === null || nearestM > radiusM, nearestM };
  });
}

// ---------------------------------------------------------------------------
// End of day
// ---------------------------------------------------------------------------

export interface TargetLine {
  key: TargetKey;
  value: number;
  min?: number;
  max?: number;
  /** Null when no target is set. */
  met: boolean | null;
}

export interface DayCounts {
  /** Doors filed as a visit. */
  visits: number;
  /** Of those, new households: a revisit adds to one already recorded. */
  households: number;
  childrenDosed: number;
  /** Children referred, including a dosed child with a referral recorded. */
  referrals: number;
  skips: number;
  flaggedVisits: number;
  flags: number;
  /** Analysed and never filed: cancelled, or still at the door. */
  notFiled: number;
}

export function dayCounts(day: VisitEvidence[], flagged: FlaggedVisit[]): DayCounts {
  const visits = day.filter((e) => e.stage === 'confirmed');
  const children = visits.flatMap((e) => e.children);
  return {
    visits: visits.length,
    households: visits.filter((e) => !e.revisit).length,
    childrenDosed: children.filter((c) => c.status === 'delivered').length,
    referrals: children.filter((c) => c.status === 'referred' || c.referralReason !== null).length,
    skips: day.filter((e) => e.stage === 'skipped').length,
    flaggedVisits: flagged.length,
    flags: flagged.reduce((sum, v) => sum + v.flags.length, 0),
    notFiled: day.filter((e) => e.stage === 'analysed').length,
  };
}

export function targetLines(counts: DayCounts, config: SupervisorConfig): TargetLine[] {
  return TARGET_KEYS.map((key) => {
    const target = config.dailyTargets[key] ?? {};
    const value = counts[key];
    const checks = [
      target.min === undefined ? null : value >= target.min,
      target.max === undefined ? null : value <= target.max,
    ].filter((c): c is boolean => c !== null);
    return {
      key,
      value,
      ...(target.min !== undefined ? { min: target.min } : {}),
      ...(target.max !== undefined ? { max: target.max } : {}),
      met: checks.length ? checks.every(Boolean) : null,
    };
  });
}

function at(point: Point): string {
  return `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
}

/** One problem on the revisit list: what happened, and what to do if it is not sorted today. */
export interface RevisitPoint {
  words: string;
  later: string;
}

/** One door to go back to. */
export interface RevisitItem {
  /** "10:35 · Visit 3f2a9c1e". */
  title: string;
  /** "12.93712, 77.62201", or null with no location. */
  place: string | null;
  points: RevisitPoint[];
}

/** Buildings near the route with no door near them: one explanation, then the list. */
export interface MissedOnRoute {
  words: string;
  later: string;
  /** Nearest first, at most `maxMissedOnRevisit`. */
  buildings: Array<{ id: string; place: string }>;
  /** Left off the list by `maxMissedOnRevisit`: on the map only. */
  more: number;
}

export interface RevisitList {
  /** Flagged visits, then skips. */
  items: RevisitItem[];
  missed: MissedOnRoute;
}

/**
 * Doors to go back to, ready to paste into a message: flagged visits, skips,
 * then buildings near the day's route with no door within the radius. No
 * names: a visit is its short id and its place.
 */
export function revisitList(
  day: VisitEvidence[],
  flagged: FlaggedVisit[],
  buildings: BuildingStatus[],
  config: SupervisorConfig,
): RevisitList {
  const items: RevisitItem[] = [];
  const listed = new Set<string>();
  const place = (e: VisitEvidence) => (e.lat !== null && e.lng !== null ? at({ lat: e.lat, lng: e.lng }) : null);
  const title = (e: VisitEvidence) =>
    `${localTime(timeOf(e), config.timezone)} · ${e.kind === 'skip' ? 'Skip' : 'Visit'} ${shortId(e.visitId)}`;

  for (const { evidence, flags } of flagged) {
    listed.add(evidence.visitId);
    items.push({
      title: title(evidence),
      place: place(evidence),
      points: flags.map(({ words, later }) => ({ words, later })),
    });
  }
  for (const evidence of day.filter((e) => e.stage === 'skipped' && !listed.has(e.visitId))) {
    const wording = config.skipped[evidence.skipReason ?? ''];
    items.push({
      title: title(evidence),
      place: place(evidence),
      points: [
        wording
          ? { words: wording.words, later: wording.later }
          : { words: 'The house was skipped.', later: config.rules.skip_no_reason.later },
      ],
    });
  }

  const missed = config.possiblyMissed;
  const values = { radiusM: config.map.missedRadiusM };
  const near = buildings
    .filter((b) => b.missed && b.nearestM !== null && b.nearestM <= config.map.revisitWithinM)
    .sort((a, b) => a.nearestM! - b.nearestM!);
  return {
    items,
    missed: {
      words: fillWords(missed.words, values),
      later: fillWords(missed.later, values),
      buildings: near
        .slice(0, config.map.maxMissedOnRevisit)
        .map((b) => ({ id: b.feature.properties.id, place: at(b.centre) })),
      more: Math.max(0, near.length - config.map.maxMissedOnRevisit),
    },
  };
}

// ---------------------------------------------------------------------------
// Everything for one day
// ---------------------------------------------------------------------------

export interface MapPoint {
  shortId: string;
  kind: 'visit' | 'skip';
  time: string;
  lat: number;
  lng: number;
  flagged: boolean;
  critical: boolean;
}

export interface DayView {
  day: string;
  counts: DayCounts;
  targets: TargetLine[];
  revisit: RevisitList;
  live: LiveItem[];
  map: {
    center: [number, number];
    zoom: number;
    points: MapPoint[];
    buildings: Buildings;
    buildingsSource: string;
    missedBuildings: number;
    radiusM: number;
    /** What a possibly missed building means, for its tooltip. */
    missedWording: { words: string; why: string; later: string };
  };
}

/** The whole page's data for one day. `window` adds the look-back days for the flags. */
export function dayView(
  dayKey: string,
  day: VisitEvidence[],
  window: VisitEvidence[],
  buildings: { buildings: Buildings; source: string },
  config: SupervisorConfig,
): DayView {
  const flagged = flaggedVisits(day, window, config);
  const byId = new Map(flagged.map((f) => [f.evidence.visitId, f]));
  const counts = dayCounts(day, flagged);
  const status = buildingStatus(buildings.buildings, day, config.map.missedRadiusM);

  const points: MapPoint[] = day.flatMap((e) => {
    if (!isFiled(e) || e.lat === null || e.lng === null) return [];
    const f = byId.get(e.visitId);
    return [
      {
        shortId: shortId(e.visitId),
        kind: e.kind,
        time: localTime(timeOf(e), config.timezone),
        lat: e.lat,
        lng: e.lng,
        flagged: Boolean(f),
        critical: Boolean(f?.critical),
      },
    ];
  });

  return {
    day: dayKey,
    counts,
    targets: targetLines(counts, config),
    revisit: revisitList(day, flagged, status, config),
    live: liveItems(flagged, config),
    map: {
      center: config.map.center,
      zoom: config.map.zoom,
      points,
      buildings: {
        type: 'FeatureCollection',
        features: status.map((s) => ({
          ...s.feature,
          properties: { ...s.feature.properties, missed: s.missed },
        })),
      },
      buildingsSource: buildings.source,
      missedBuildings: status.filter((s) => s.missed).length,
      radiusM: config.map.missedRadiusM,
      missedWording: {
        words: fillWords(config.possiblyMissed.words, { radiusM: config.map.missedRadiusM }),
        why: fillWords(config.possiblyMissed.why, { radiusM: config.map.missedRadiusM }),
        later: fillWords(config.possiblyMissed.later, { radiusM: config.map.missedRadiusM }),
      },
    },
  };
}
