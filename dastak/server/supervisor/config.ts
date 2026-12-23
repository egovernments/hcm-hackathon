/**
 * The supervisor page's settings: `config/supervisor-flags.json`.
 *
 * Each flag's code is fixed here, because each one has its own check in
 * `flags.ts`. Whether it runs, how serious it is, its threshold and the words
 * the supervisor reads all come from the file.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_ROOT } from '../paths';

export const FLAG_CODES = [
  'short_visit',
  'poor_gps',
  'no_caregiver_voice',
  'no_pack_seen',
  'doorway_reused',
  'visits_too_close',
  'sick_child_dosed',
  'refusal_no_reason',
  'skip_no_reason',
] as const;

export type FlagCode = (typeof FLAG_CODES)[number];
export type Severity = 'critical' | 'warning';

export interface FlagRule {
  enabled: boolean;
  severity: Severity;
  /** Plain words, with `{placeholders}` filled from the visit. */
  words: string;
  minMinutes?: number;
  maxAccuracyM?: number;
  maxHammingDistance?: number;
  lookbackDays?: number;
  minDistanceM?: number;
}

export const TARGET_KEYS = [
  'visits',
  'households',
  'childrenDosed',
  'referrals',
  'skips',
  'flaggedVisits',
] as const;

export type TargetKey = (typeof TARGET_KEYS)[number];

/** `min`: at least this many is good. `max`: more than this is a concern. */
export interface Target {
  min?: number;
  max?: number;
}

export interface MapConfig {
  center: [number, number];
  zoom: number;
  bbox: { south: number; west: number; north: number; east: number };
  overpassUrl: string;
  overpassTimeoutMs: number;
  cacheMinutes: number;
  missedRadiusM: number;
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
  dailyTargets: Partial<Record<TargetKey, Target>>;
  /** By worker id. A phone is personal data: set it on the server, never commit one. */
  workers: Record<string, { phone?: string }>;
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
    if (typeof rule.words !== 'string' || !rule.words.trim()) fail(`rules.${code}.words is empty`);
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

  for (const [key, target] of Object.entries(config.dailyTargets ?? {})) {
    if (!(TARGET_KEYS as readonly string[]).includes(key)) fail(`dailyTargets.${key} is unknown`);
    if (target.min !== undefined && !isNum(target.min)) fail(`dailyTargets.${key}.min`);
    if (target.max !== undefined && !isNum(target.max)) fail(`dailyTargets.${key}.max`);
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
  for (const key of ['zoom', 'overpassTimeoutMs', 'cacheMinutes', 'missedRadiusM', 'revisitWithinM', 'maxMissedOnRevisit'] as const) {
    if (!isNum(map[key])) fail(`map.${key} must be a number`);
  }
  if (!/^https:\/\//.test(map.overpassUrl)) fail('map.overpassUrl must be an https URL');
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
