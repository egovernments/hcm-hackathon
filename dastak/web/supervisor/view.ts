/**
 * Pure helpers for the supervisor page: words, styles and links, with no DOM.
 * The wire types mirror `server/supervisor/report.ts`.
 */

/** One problem, in four plain parts. */
export interface Flag {
  code: string;
  severity: 'critical' | 'warning';
  /** What happened. */
  words: string;
  /** Why it matters. */
  why: string;
  /** What to do during the day. */
  now: string;
  /** What to do if it is not sorted today. */
  later: string;
}

export type DoorStatus = 'critical' | 'flagged' | 'clean';

/** A child: its number among the visit's children, and its age band. Never a name. */
export interface CardChild {
  /** Counted among the children only, from one. */
  number: number;
  /** How many children the visit recorded. */
  of: number;
  age: string;
  status: string;
}

/** One door, on the Live list and in its map popup. */
export interface DoorCard {
  visitId: string;
  shortId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  time: string;
  status: DoorStatus;
  flags: Flag[];
  /** Why a green door passed. */
  passed: string[];
  hcmHouseholdId: string | null;
  children: CardChild[];
  lat: number | null;
  lng: number | null;
  phone: string | null;
}

export interface RevisitItem {
  title: string;
  place: string | null;
  points: Array<{ words: string; later: string }>;
}

export interface RevisitList {
  items: RevisitItem[];
  missed: { words: string; later: string; buildings: Array<{ id: string; place: string }>; more: number };
}

export interface LiveAnswer {
  day: string;
  refreshSeconds: number;
  items: DoorCard[];
  revisit: RevisitList;
}

export interface BuildingFeature {
  type: 'Feature';
  properties: { id: string; missed?: boolean };
  geometry: { type: 'Polygon'; coordinates: number[][][] };
}

export interface MissedWording {
  words: string;
  why: string;
  later: string;
}

export interface MapAnswer {
  day: string;
  doors: DoorCard[];
  map: {
    center: [number, number];
    zoom: number;
    buildings: { type: 'FeatureCollection'; features: BuildingFeature[] };
    buildingsSource: string;
    missedBuildings: number;
    radiusM: number;
    routeWithinM: number;
    tiles: { url: string; maxZoom: number; attribution: string; referrerPolicy: string };
    missedWording: MissedWording;
  };
}

/** A `tel:` link, or null when the number has nothing dialable in it. */
export function telHref(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  return /\d{3,}/.test(digits) ? `tel:${digits}` : null;
}

/** "Worker w-12", or a plain statement when the phone sent no worker id. */
export function workerLabel(workerId: string): string {
  return workerId ? `Worker ${workerId}` : 'Worker not recorded';
}

/** The headline over the live list. */
export function liveSummary(items: DoorCard[]): string {
  if (items.length === 0) return 'No flagged visits today.';
  const critical = items.filter((i) => i.status === 'critical').length;
  const visits = items.length === 1 ? '1 flagged visit' : `${items.length} flagged visits`;
  return critical ? `${visits}, ${critical} critical` : visits;
}

const BADGES: Record<DoorStatus, string> = { critical: 'Critical', flagged: 'Check', clean: 'Passed' };

export function badgeText(status: DoorStatus): string {
  return BADGES[status];
}

const CHILD_STATUS: Record<string, string> = {
  delivered: 'dosed',
  refused: 'refused',
  absent: 'absent',
  referred: 'referred',
  not_due: 'no dose due',
};

/** "Child 1 of 2 (12-59 months): dosed". */
export function childText(child: CardChild): string {
  return `Child ${child.number} of ${child.of} (${child.age}): ${CHILD_STATUS[child.status] ?? child.status}`;
}

/**
 * The text the Copy button puts on the clipboard: each door with what
 * happened and what to do if it is not sorted today, ready to paste into a
 * message to the team.
 */
export function revisitText(day: string, list: RevisitList): string {
  const { items, missed } = list;
  if (items.length === 0 && missed.buildings.length === 0) return `Revisit list for ${day}: nothing to revisit.`;
  const lines = [`Revisit list for ${day}:`];
  items.forEach((item, i) => {
    lines.push('', `${i + 1}. ${item.title}${item.place ? ` · ${item.place}` : ''}`);
    for (const point of item.points) {
      lines.push(`   What happened: ${point.words}`, `   If not sorted today: ${point.later}`);
    }
  });
  if (missed.buildings.length) {
    lines.push(
      '',
      `Possibly missed buildings near the route, nearest first:`,
      `   What happened: ${missed.words}`,
      `   If not sorted today: ${missed.later}`,
      ...missed.buildings.map((b) => `   - Building ${b.id} · ${b.place}`),
    );
    if (missed.more > 0) lines.push(`   …and ${missed.more} more: see the map.`);
  }
  return lines.join('\n');
}

/** "9 doors and 173 buildings near the route." */
export function revisitCount(list: RevisitList): string {
  const doors = list.items.length;
  const near = list.missed.buildings.length + list.missed.more;
  return `${doors === 1 ? '1 door' : `${doors} doors`} and ${near === 1 ? '1 building' : `${near} buildings`} to go back to.`;
}

/** The hover text on a possibly missed building. */
export function missedTooltip(wording: MissedWording): string {
  return `Possibly missed. ${wording.words} ${wording.why} If not sorted today: ${wording.later}`;
}

/** The headline over the map: the count is exactly the buildings shaded. */
export function mapSummary(answer: MapAnswer): string {
  const doors = answer.doors.filter((d) => d.lat !== null && d.lng !== null).length;
  const { missedBuildings: missed, routeWithinM, radiusM } = answer.map;
  const buildings = missed === 1 ? '1 possibly missed building' : `${missed} possibly missed buildings`;
  return (
    `${doors === 1 ? '1 door' : `${doors} doors`} on ${answer.day} · ${buildings}` +
    ` (no door within ${radiusM} m, but one within ${routeWithinM} m)`
  );
}

/**
 * South-west and north-east corners around the day's doors, so the map opens
 * on the route rather than a fixed centre. Null with no located doors.
 */
export function pointBounds(
  doors: Array<{ lat: number | null; lng: number | null }>,
): [[number, number], [number, number]] | null {
  const located = doors.filter((d): d is { lat: number; lng: number } => d.lat !== null && d.lng !== null);
  if (located.length === 0) return null;
  const lats = located.map((p) => p.lat);
  const lngs = located.map((p) => p.lng);
  return [
    [Math.min(...lats), Math.min(...lngs)],
    [Math.max(...lats), Math.max(...lngs)],
  ];
}

export const STATUS_COLOURS: Record<DoorStatus, string> = {
  critical: '#b91c1c',
  flagged: '#ea580c',
  clean: '#15803d',
};

export interface PointStyle {
  radius: number;
  color: string;
  fillColor: string;
  fillOpacity: number;
  weight: number;
  dashArray?: string;
}

/** Red critical, orange flagged, green clean. A skip has a dashed ring. */
export function doorStyle(door: DoorCard): PointStyle {
  return {
    radius: door.status === 'clean' ? 8 : 10,
    color: '#0f172a',
    fillColor: STATUS_COLOURS[door.status],
    fillOpacity: 0.95,
    weight: 2,
    ...(door.kind === 'skip' ? { dashArray: '3 3' } : {}),
  };
}

export function doorLabel(door: DoorCard): string {
  const what = door.kind === 'skip' ? 'Skip' : 'Visit';
  const status = door.status === 'critical' ? 'critical' : door.status === 'flagged' ? 'flagged' : 'passed';
  return `${door.time} ${what} ${door.shortId}, ${status}. Tap for its card.`;
}

export function buildingStyle(missed: boolean): {
  color: string;
  weight: number;
  fillColor: string;
  fillOpacity: number;
  dashArray?: string;
} {
  return missed
    ? { color: '#c2410c', weight: 2, fillColor: '#fb923c', fillOpacity: 0.45, dashArray: '4 3' }
    : { color: '#94a3b8', weight: 1, fillColor: '#e2e8f0', fillOpacity: 0.3 };
}
