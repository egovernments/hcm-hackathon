/**
 * What the supervisor page shows, built from evidence: one card per door, the
 * live list, the revisit list and the coverage map.
 *
 * Pure: everything comes in as arguments, so each view is testable without a
 * database, a clock or Overpass.
 */

import { fillWords, localTime, type SupervisorConfig, type TileConfig } from './config';
import type { ChildEvidence, VisitEvidence } from './evidence';
import { ageText, childPlace, flaggedVisits, isFiled, shortId, type Flag, type FlaggedVisit } from './flags';
import type { BuildingFeature, Buildings } from './buildings';
import { distanceM, distanceToRingM, ringCentre, type Point } from './geo';
import { timeOf } from './store';

// ---------------------------------------------------------------------------
// One card per door
// ---------------------------------------------------------------------------

/** Red, orange or green, on the card and on the map. */
export type DoorStatus = 'critical' | 'flagged' | 'clean';

/** A child on a card: its number among the visit's children, and its age band. Never a name. */
export interface CardChild {
  /** Counted among the children only, from one. */
  number: number;
  /** How many children the visit recorded. */
  of: number;
  /** "3-11 months", or "age not recorded". */
  age: string;
  status: string;
}

/** Everything the page shows about one door, on the Live list and in its map popup. */
export interface DoorCard {
  visitId: string;
  shortId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  /** The configured label when there is no worker id, else null. */
  unnamedWorker: string | null;
  /** HH:MM in the configured zone. */
  time: string;
  status: DoorStatus;
  flags: Flag[];
  /** For a door with no flag: why it passed, one line per fact known. Empty otherwise. */
  passed: string[];
  /** HCM's household id, to look the door up in HCM. Null before it was filed or on older rows. */
  hcmHouseholdId: string | null;
  children: CardChild[];
  /** Null with no GPS fix: such a door is on the list but not on the map. */
  lat: number | null;
  lng: number | null;
  /** `tel:` number from config, when one is set for this worker. */
  phone: string | null;
}

function childOf(child: ChildEvidence, children: readonly ChildEvidence[]): CardChild {
  return { ...childPlace(child, children), age: ageText(child), status: child.status };
}

/** Why a door with no flag passed, from the facts that are known for it. */
export function passedLines(evidence: VisitEvidence, config: SupervisorConfig): string[] {
  const { passed } = config;
  const lines: string[] = [];
  if (evidence.kind === 'skip') {
    const wording = config.skipped[evidence.skipReason ?? ''];
    if (wording) lines.push(wording.words);
    if (evidence.skipReasonGiven) lines.push(passed.skipReasonGiven);
  } else {
    if (evidence.minutes !== null) lines.push(fillWords(passed.minutes, { minutes: evidence.minutes }));
    if (evidence.caregiverVoice === 'heard') lines.push(passed.caregiverHeard);
    else if (evidence.caregiverVoice === 'unknown') lines.push(passed.caregiverUnknown);
    const dosed = evidence.children.filter((c) => c.status === 'delivered');
    lines.push(dosed.length ? passed.packSeen : passed.noChildDosed);
  }
  if (evidence.accuracyM !== null) lines.push(fillWords(passed.gps, { accuracyM: Math.round(evidence.accuracyM) }));
  return lines;
}

export function doorCard(evidence: VisitEvidence, flags: Flag[], config: SupervisorConfig): DoorCard {
  const status: DoorStatus = flags.some((f) => f.severity === 'critical')
    ? 'critical'
    : flags.length
      ? 'flagged'
      : 'clean';
  return {
    visitId: evidence.visitId,
    shortId: shortId(evidence.visitId),
    kind: evidence.kind,
    workerId: evidence.workerId,
    unnamedWorker: evidence.workerId ? null : config.unnamedWorker?.trim() || null,
    time: localTime(timeOf(evidence), config.timezone),
    status,
    flags,
    passed: status === 'clean' ? passedLines(evidence, config) : [],
    hcmHouseholdId: evidence.hcmHouseholdId ?? null,
    children: evidence.children.map((child) => childOf(child, evidence.children)),
    lat: evidence.lat,
    lng: evidence.lng,
    phone: config.workers[evidence.workerId]?.phone?.trim() || null,
  };
}

/** Every filed door of the day, flagged or not, newest first. */
export function doorCards(day: VisitEvidence[], flagged: FlaggedVisit[], config: SupervisorConfig): DoorCard[] {
  const flagsOf = new Map(flagged.map((f) => [f.evidence.visitId, f.flags]));
  return day
    .filter(isFiled)
    .sort((a, b) => timeOf(b).localeCompare(timeOf(a)))
    .map((e) => doorCard(e, flagsOf.get(e.visitId) ?? [], config));
}

// ---------------------------------------------------------------------------
// Missed buildings
// ---------------------------------------------------------------------------

export interface BuildingStatus {
  feature: BuildingFeature;
  centre: Point;
  /**
   * Possibly missed: no door within `missedRadiusM`, but one within
   * `revisitWithinM`, so it is on a street the worker walked that day. A
   * building far from every door is not counted: nobody was sent there.
   */
  missed: boolean;
  /** Metres to the nearest door of the day, or null with no doors. */
  nearestM: number | null;
}

function pointsOf(evidence: VisitEvidence[]): Point[] {
  return evidence.flatMap((e) => (isFiled(e) && e.lat !== null && e.lng !== null ? [{ lat: e.lat, lng: e.lng }] : []));
}

/** Each building, and whether it is possibly missed on the day's route. */
export function buildingStatus(
  buildings: Buildings,
  day: VisitEvidence[],
  missedRadiusM: number,
  routeWithinM: number,
): BuildingStatus[] {
  const doors = pointsOf(day);
  return buildings.features.map((feature) => {
    const ring = feature.geometry.coordinates[0] ?? [];
    const centre = ringCentre(ring);
    let nearestM: number | null = null;
    for (const door of doors) {
      // Cheap first: no building in a ward is 500 m across, so far is far enough.
      const rough = distanceM(door, centre);
      const metres = rough > routeWithinM + 500 ? rough : distanceToRingM(door, ring);
      nearestM = nearestM === null ? metres : Math.min(nearestM, metres);
    }
    const missed = nearestM !== null && nearestM > missedRadiusM && nearestM <= routeWithinM;
    return { feature, centre, missed, nearestM };
  });
}

// ---------------------------------------------------------------------------
// Revisit list
// ---------------------------------------------------------------------------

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
 * then the possibly missed buildings. No names: a visit is its short id and
 * its place.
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
  const near = buildings.filter((b) => b.missed).sort((a, b) => a.nearestM! - b.nearestM!);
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
// The two tabs
// ---------------------------------------------------------------------------

/** The Live tab: flagged doors of one day, critical first, and the revisit list. */
export interface LiveView {
  day: string;
  refreshSeconds: number;
  items: DoorCard[];
  revisit: RevisitList;
}

/** The Map tab: every door of the day and the buildings around them. */
export interface MapView {
  day: string;
  doors: DoorCard[];
  map: {
    center: [number, number];
    zoom: number;
    buildings: Buildings;
    buildingsSource: string;
    /** Shaded on the map, and the headline count: the same number. */
    missedBuildings: number;
    radiusM: number;
    routeWithinM: number;
    /** Doors this close share one dot. */
    groupWithinM: number;
    tiles: TileConfig;
    /** What a possibly missed building means, for its tooltip. */
    missedWording: { words: string; why: string; later: string };
  };
}

function statusOf(day: VisitEvidence[], buildings: Buildings, config: SupervisorConfig): BuildingStatus[] {
  return buildingStatus(buildings, day, config.map.missedRadiusM, config.map.revisitWithinM);
}

/** `window` adds the look-back days, for the doorway and distance flags. */
export function liveView(
  dayKey: string,
  day: VisitEvidence[],
  window: VisitEvidence[],
  buildings: Buildings,
  config: SupervisorConfig,
): LiveView {
  const flagged = flaggedVisits(day, window, config);
  return {
    day: dayKey,
    refreshSeconds: config.liveRefreshSeconds,
    items: flagged.map(({ evidence, flags }) => doorCard(evidence, flags, config)),
    revisit: revisitList(day, flagged, statusOf(day, buildings, config), config),
  };
}

export function mapView(
  dayKey: string,
  day: VisitEvidence[],
  window: VisitEvidence[],
  buildings: { buildings: Buildings; source: string },
  config: SupervisorConfig,
): MapView {
  const flagged = flaggedVisits(day, window, config);
  const status = statusOf(day, buildings.buildings, config);
  const values = { radiusM: config.map.missedRadiusM };
  return {
    day: dayKey,
    doors: doorCards(day, flagged, config),
    map: {
      center: config.map.center,
      zoom: config.map.zoom,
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
      routeWithinM: config.map.revisitWithinM,
      groupWithinM: config.map.groupWithinM,
      tiles: config.map.tiles,
      missedWording: {
        words: fillWords(config.possiblyMissed.words, values),
        why: fillWords(config.possiblyMissed.why, values),
        later: fillWords(config.possiblyMissed.later, values),
      },
    },
  };
}
