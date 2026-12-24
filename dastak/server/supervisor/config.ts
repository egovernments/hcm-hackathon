/**
 * The supervisor page's settings: `config/supervisor-flags.json`.
 *
 * Each flag's code is fixed here, because each one has its own check in
 * `flags.ts`. Whether it runs, how serious it is, its threshold and the four
 * plain parts the supervisor reads all come from the file.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_ROOT } from '../paths';

export const FLAG_CODES = [
  'sick_child_dosed',
  'short_visit',
  'wrong_pack',
  'key_message_missed',
  'poor_gps',
  'no_caregiver_voice',
  'no_pack_seen',
  'doorway_reused',
  'visits_too_close',
  'refusal_no_reason',
  'skip_no_reason',
] as const;

export type FlagCode = (typeof FLAG_CODES)[number];
export type Severity = 'critical' | 'warning';

/**
 * What a reader who never saw the system needs about one problem. Plain
 * words, with `{placeholders}` filled from the visit.
 */
export interface FlagWording {
  /** What happened. */
  words: string;
  /** Why it matters. */
  why: string;
  /** What to do during the day. */
  now: string;
  /** What to do if it is not sorted today. */
  later: string;
}

export const WORDING_PARTS = ['words', 'why', 'now', 'later'] as const;

export const PASSED_LINES = [
  'minutes',
  'caregiverHeard',
  'caregiverUnknown',
  'packSeen',
  'noChildDosed',
  'gps',
  'skipReasonGiven',
] as const;

export type PassedLine = (typeof PASSED_LINES)[number];

export interface FlagRule extends FlagWording {
  /** The rule's plain name in the page's Rules panel. */
  name: string;
  /** What sets it off, with `{placeholders}` for this rule's thresholds. */
  trigger: string;
  /** Where the rule comes from. The page says so when there is none. */
  source?: string;
  enabled: boolean;
  severity: Severity;
  minMinutes?: number;
  maxAccuracyM?: number;
  maxHammingDistance?: number;
  lookbackDays?: number;
  minDistanceM?: number;
  /**
   * `key_message_missed` only: the SOP step ids that count, each with the
   * plain words for it. Any other missed SOP item is not a flag.
   */
  messages?: Record<string, string>;
  /**
   * `no_pack_seen` only: the SOP step ids that are the brain's own evidence of
   * the dose. Covered means the worker said the dose or tablets were given;
   * partial means a clear photo of the pack being handed over. Either one
   * clears the flag, as it does for the brain.
   */
  evidenceSteps?: string[];
}

export interface TileConfig {
  /** Leaflet URL template, https only. */
  url: string;
  maxZoom: number;
  /** HTML, shown in the map's corner: the tile provider's required credit. */
  attribution: string;
  /** Sent on each tile request. Tile servers refuse a request with no referrer. */
  referrerPolicy: string;
}

export interface MapConfig {
  center: [number, number];
  zoom: number;
  bbox: { south: number; west: number; north: number; east: number };
  /** The background map, passed to Leaflet's tile layer as is. */
  tiles: TileConfig;
  overpassUrl: string;
  overpassTimeoutMs: number;
  cacheMinutes: number;
  missedRadiusM: number;
  /** Doors this close are one dot with a count on the map, fanned out on tap. */
  groupWithinM: number;
  /**
   * A missed building goes on the revisit list only when it is this close to
   * one of the day's doors: the street the worker walked, not the whole map.
   */
  revisitWithinM: number;
  /** At most this many missed buildings on the revisit list, nearest first; the map shows all. */
  maxMissedOnRevisit: number;
  /** File name inside `config/`. */
  fallbackGeoJson: string;
}

export interface SupervisorConfig {
  /** IANA zone the working day is counted in. */
  timezone: string;
  liveRefreshSeconds: number;
  rules: Record<FlagCode, FlagRule>;
  /** A building with no door near it: on the map and the revisit list. */
  possiblyMissed: Omit<FlagWording, 'now'>;
  /** A skip with a reason, by reason: not a flag, but still a door for the revisit list. */
  skipped: Record<string, Pick<FlagWording, 'words' | 'later'>>;
  /** Why a door with no flag passed: the lines on its green card. */
  passed: Record<PassedLine, string>;
  /** By worker id. A phone is personal data: set it on the server, never commit one. */
  workers: Record<string, { phone?: string }>;
  /** A made-up name shown when a visit carries no worker id. Unset: the page says none was recorded. */
  unnamedWorker?: string;
  map: MapConfig;
}

function fail(message: string): never {
  throw new Error(`supervisor-flags.json: ${message}`);
}

function isNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Check a parsed file. Throws with the first problem found. */
export function validateSupervisorConfig(raw: unknown): SupervisorConfig {
  if (typeof raw !== 'object' || raw === null) fail('must be an object');
  const config = raw as SupervisorConfig;

  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone });
  } catch {
    fail(`timezone "${String(config.timezone)}" is not a known zone`);
  }
  if (!isNum(config.liveRefreshSeconds) || config.liveRefreshSeconds < 5) {
    fail('liveRefreshSeconds must be a number of at least 5');
  }

  for (const code of FLAG_CODES) {
    const rule = config.rules?.[code];
    if (!rule) fail(`rules.${code} is missing`);
    if (typeof rule.enabled !== 'boolean') fail(`rules.${code}.enabled must be true or false`);
    if (rule.severity !== 'critical' && rule.severity !== 'warning') {
      fail(`rules.${code}.severity must be "critical" or "warning"`);
    }
    for (const part of ['name', 'trigger'] as const) {
      if (typeof rule[part] !== 'string' || !rule[part].trim()) fail(`rules.${code}.${part} is empty`);
    }
    if (rule.source !== undefined && typeof rule.source !== 'string') fail(`rules.${code}.source must be text`);
    for (const part of WORDING_PARTS) {
      if (typeof rule[part] !== 'string' || !rule[part].trim()) fail(`rules.${code}.${part} is empty`);
    }
  }
  const messages = config.rules.key_message_missed.messages;
  if (
    typeof messages !== 'object' ||
    messages === null ||
    Object.keys(messages).length === 0 ||
    !Object.values(messages).every((m) => typeof m === 'string' && m.trim())
  ) {
    fail('rules.key_message_missed.messages must map SOP step ids to plain words');
  }
  const evidenceSteps = config.rules.no_pack_seen.evidenceSteps;
  if (
    !Array.isArray(evidenceSteps) ||
    evidenceSteps.length === 0 ||
    !evidenceSteps.every((id) => typeof id === 'string' && id.trim())
  ) {
    fail('rules.no_pack_seen.evidenceSteps must list the SOP step ids that show the dose was given');
  }
  for (const part of ['words', 'why', 'later'] as const) {
    const value = config.possiblyMissed?.[part];
    if (typeof value !== 'string' || !value.trim()) fail(`possiblyMissed.${part} is empty`);
  }
  if (typeof config.skipped !== 'object' || config.skipped === null) fail('skipped must be an object');
  for (const [reason, wording] of Object.entries(config.skipped)) {
    if (reason.startsWith('/')) continue;
    for (const part of ['words', 'later'] as const) {
      if (typeof wording?.[part] !== 'string' || !wording[part].trim()) fail(`skipped.${reason}.${part} is empty`);
    }
  }
  const needs: Array<[FlagCode, keyof FlagRule]> = [
    ['short_visit', 'minMinutes'],
    ['poor_gps', 'maxAccuracyM'],
    ['doorway_reused', 'maxHammingDistance'],
    ['doorway_reused', 'lookbackDays'],
    ['visits_too_close', 'minDistanceM'],
  ];
  for (const [code, key] of needs) {
    if (!isNum(config.rules[code][key])) fail(`rules.${code}.${key} must be a number`);
  }

  for (const line of PASSED_LINES) {
    const value = config.passed?.[line];
    if (typeof value !== 'string' || !value.trim()) fail(`passed.${line} is empty`);
  }

  if (config.unnamedWorker !== undefined && typeof config.unnamedWorker !== 'string') {
    fail('unnamedWorker must be text');
  }

  if (typeof config.workers !== 'object' || config.workers === null) fail('workers must be an object');

  const map = config.map;
  if (!map) fail('map is missing');
  const { bbox } = map;
  if (!bbox || ![bbox.south, bbox.west, bbox.north, bbox.east].every(isNum)) {
    fail('map.bbox needs south, west, north and east');
  }
  if (bbox.south >= bbox.north || bbox.west >= bbox.east) fail('map.bbox is inside out');
  if (!Array.isArray(map.center) || !map.center.every(isNum)) fail('map.center must be [lat, lng]');
  for (const key of ['zoom', 'overpassTimeoutMs', 'cacheMinutes', 'groupWithinM', 'missedRadiusM', 'revisitWithinM', 'maxMissedOnRevisit'] as const) {
    if (!isNum(map[key])) fail(`map.${key} must be a number`);
  }
  if (!/^https:\/\//.test(map.overpassUrl)) fail('map.overpassUrl must be an https URL');
  const tiles = map.tiles;
  if (!tiles || typeof tiles.url !== 'string' || !/^https:\/\//.test(tiles.url)) fail('map.tiles.url must be an https URL');
  if (typeof tiles.attribution !== 'string' || !tiles.attribution.trim()) fail('map.tiles.attribution is empty');
  if (!isNum(tiles.maxZoom)) fail('map.tiles.maxZoom must be a number');
  if (tiles.referrerPolicy === 'no-referrer' || typeof tiles.referrerPolicy !== 'string') {
    fail('map.tiles.referrerPolicy must send a referrer: tile servers refuse requests without one');
  }
  if (path.basename(map.fallbackGeoJson) !== map.fallbackGeoJson) {
    fail('map.fallbackGeoJson must be a file name inside config/');
  }

  return config;
}

let cached: SupervisorConfig | null = null;

/** The file, read and checked once. */
export function loadSupervisorConfig(): SupervisorConfig {
  if (cached) return cached;
  const file = path.join(CONFIG_ROOT, 'supervisor-flags.json');
  cached = validateSupervisorConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  return cached;
}

/** Test seam. */
export function clearSupervisorConfigCache(): void {
  cached = null;
}

/** Fill `{name}` placeholders. Unknown names are left as they are. */
export function fillWords(words: string, values: Record<string, string | number>): string {
  return words.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}

/** The calendar day of an instant, in the configured zone, as YYYY-MM-DD. */
export function localDay(iso: string | Date, timezone: string): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Hours and minutes of an instant, in the configured zone, as HH:MM. */
export function localTime(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}
