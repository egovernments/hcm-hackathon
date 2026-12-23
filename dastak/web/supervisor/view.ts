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

export interface LiveItem {
  visitId: string;
  shortId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  time: string;
  critical: boolean;
  flags: Flag[];
  phone: string | null;
}

export interface LiveAnswer {
  day: string;
  refreshSeconds: number;
  items: LiveItem[];
}

export interface TargetLine {
  key: string;
  value: number;
  min?: number;
  max?: number;
  met: boolean | null;
}

export interface MapPoint {
  shortId: string;
  kind: 'visit' | 'skip';
  time: string;
  lat: number;
  lng: number;
  flagged: boolean;
  critical: boolean;
}

export interface BuildingFeature {
  type: 'Feature';
  properties: { id: string; missed?: boolean };
  geometry: { type: 'Polygon'; coordinates: number[][][] };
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

export interface MissedWording {
  words: string;
  why: string;
  later: string;
}

export interface DayAnswer {
  day: string;
  counts: Record<string, number>;
  targets: TargetLine[];
  revisit: RevisitList;
  live: LiveItem[];
  map: {
    center: [number, number];
    zoom: number;
    points: MapPoint[];
    buildings: { type: 'FeatureCollection'; features: BuildingFeature[] };
    buildingsSource: string;
    missedBuildings: number;
    radiusM: number;
    missedWording: MissedWording;
  };
}

const LABELS: Record<string, string> = {
  visits: 'Visits',
  households: 'New households',
  childrenDosed: 'Children dosed',
  referrals: 'Referrals',
  skips: 'Skips',
  flaggedVisits: 'Flagged visits',
};

export function targetLabel(key: string): string {
  return LABELS[key] ?? key;
}

/** "at least 25", "at most 3", "between 2 and 5", or "no target". */
export function targetText(line: TargetLine): string {
  if (line.min !== undefined && line.max !== undefined) return `between ${line.min} and ${line.max}`;
  if (line.min !== undefined) return `at least ${line.min}`;
  if (line.max !== undefined) return `at most ${line.max}`;
  return 'no target';
}

export function targetStatus(line: TargetLine): 'On target' | 'Off target' | '' {
  if (line.met === null) return '';
  return line.met ? 'On target' : 'Off target';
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
export function liveSummary(items: LiveItem[]): string {
  if (items.length === 0) return 'No flagged visits today.';
  const critical = items.filter((i) => i.critical).length;
  const visits = items.length === 1 ? '1 flagged visit' : `${items.length} flagged visits`;
  return critical ? `${visits}, ${critical} critical` : visits;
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

/** The hover text on a possibly missed building. */
export function missedTooltip(wording: MissedWording): string {
  return `Possibly missed. ${wording.words} ${wording.why} If not sorted today: ${wording.later}`;
}

/**
 * South-west and north-east corners around the day's doors, so the map opens
 * on the route rather than a fixed centre. Null with no doors.
 */
export function pointBounds(points: MapPoint[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return [
    [Math.min(...lats), Math.min(...lngs)],
    [Math.max(...lats), Math.max(...lngs)],
  ];
}

export interface PointStyle {
  radius: number;
  color: string;
  fillColor: string;
  fillOpacity: number;
  weight: number;
}

/** Visits green, skips blue; a flag adds a thick red (critical) or amber ring. */
export function pointStyle(point: MapPoint): PointStyle {
  const ring = point.critical ? '#b91c1c' : point.flagged ? '#b45309' : '#1e293b';
  return {
    radius: point.flagged ? 9 : 7,
    color: ring,
    fillColor: point.kind === 'skip' ? '#2563eb' : '#15803d',
    fillOpacity: 0.9,
    weight: point.flagged ? 4 : 1.5,
  };
}

export function pointLabel(point: MapPoint): string {
  const what = point.kind === 'skip' ? 'Skip' : 'Visit';
  const flag = point.critical ? ' (critical flag)' : point.flagged ? ' (flagged)' : '';
  return `${point.time} ${what} ${point.shortId}${flag}`;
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
    : { color: '#64748b', weight: 1, fillColor: '#cbd5e1', fillOpacity: 0.35 };
}
