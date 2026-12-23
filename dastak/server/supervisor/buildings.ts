/**
 * Building footprints for the coverage map, from OpenStreetMap.
 *
 * Asked of Overpass on the server (only the map's bounding box is sent, never
 * a visit), kept in memory for `map.cacheMinutes`. When Overpass is slow or
 * down, the GeoJSON cached in `config/` is used instead, so the map still
 * works in the field with no route to Overpass.
 */

import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_ROOT } from '../paths';
import type { MapConfig } from './config';

export interface BuildingFeature {
  type: 'Feature';
  /** `missed` is set by the report: no door within the radius. */
  properties: { id: string; missed?: boolean };
  geometry: { type: 'Polygon'; coordinates: number[][][] };
}

export interface Buildings {
  type: 'FeatureCollection';
  features: BuildingFeature[];
}

export interface BuildingsAnswer {
  buildings: Buildings;
  source: 'overpass' | 'cached file' | 'none';
}

interface OverpassWay {
  type: string;
  id: number;
  geometry?: Array<{ lat: number; lon: number }>;
}

/** The Overpass QL for every building way in a box. */
export function overpassQuery(bbox: MapConfig['bbox'], timeoutS = 25): string {
  return `[out:json][timeout:${timeoutS}];way["building"](${bbox.south},${bbox.west},${bbox.north},${bbox.east});out geom;`;
}

/** Overpass `out geom` JSON to GeoJSON polygons. Open or degenerate outlines are dropped. */
export function overpassToGeoJson(raw: unknown): Buildings {
  const elements = (raw as { elements?: unknown })?.elements;
  const features: BuildingFeature[] = [];
  for (const element of Array.isArray(elements) ? (elements as OverpassWay[]) : []) {
    if (element?.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 4) continue;
    // Six decimals is about 10 cm: plenty for a footprint, and half the size.
    const ring = element.geometry.map((p) => [round6(p.lon), round6(p.lat)]);
    const [first, last] = [ring[0]!, ring.at(-1)!];
    if (first[0] !== last[0] || first[1] !== last[1]) continue;
    features.push({
      type: 'Feature',
      properties: { id: `way/${element.id}` },
      geometry: { type: 'Polygon', coordinates: [ring] },
    });
  }
  return { type: 'FeatureCollection', features };
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

let defaultFetcher: Fetcher = (url, init) => fetch(url, init);

/** Test seam: tests run offline and must never reach Overpass. */
export function setBuildingsFetcher(fetcher: Fetcher): void {
  defaultFetcher = fetcher;
}

let memo: { answer: BuildingsAnswer; until: number } | null = null;

/** Test seam. */
export function clearBuildingsCache(): void {
  memo = null;
}

/** The cached file in config/, or an empty collection when it is missing or broken. */
export function fallbackBuildings(map: MapConfig): BuildingsAnswer {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(CONFIG_ROOT, map.fallbackGeoJson), 'utf8')) as Buildings;
    if (raw?.type === 'FeatureCollection' && Array.isArray(raw.features)) {
      return { buildings: raw, source: 'cached file' };
    }
  } catch {
    // Reported below as source "none".
  }
  return { buildings: { type: 'FeatureCollection', features: [] }, source: 'none' };
}

/** Footprints for the configured area: Overpass when it answers in time, else the cached file. */
export async function loadBuildings(
  map: MapConfig,
  fetcher: Fetcher = defaultFetcher,
  now: number = Date.now(),
): Promise<BuildingsAnswer> {
  if (memo && memo.until > now) return memo.answer;

  let answer: BuildingsAnswer;
  try {
    const response = await fetcher(map.overpassUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'dastak-supervisor' },
      body: new URLSearchParams({ data: overpassQuery(map.bbox, Math.ceil(map.overpassTimeoutMs / 1000)) }),
      signal: AbortSignal.timeout(map.overpassTimeoutMs),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buildings = overpassToGeoJson(await response.json());
    if (buildings.features.length === 0) throw new Error('no buildings');
    answer = { buildings, source: 'overpass' };
  } catch (err) {
    // Our own messages ("HTTP 504", "no buildings") or the error's name: never a body.
    const reason = err instanceof Error ? (err.name === 'Error' ? err.message : err.name) : 'error';
    console.error(`overpass unavailable (${reason}), using the cached footprints`);
    answer = fallbackBuildings(map);
    // Try Overpass again in five minutes rather than holding the fallback all day.
    memo = { answer, until: now + 5 * 60_000 };
    return answer;
  }
  memo = { answer, until: now + map.cacheMinutes * 60_000 };
  return answer;
}

let inflight: Promise<BuildingsAnswer> | null = null;

/**
 * What the page gets without waiting: the last answer while it is fresh,
 * otherwise the last answer (or the cached file) now, with Overpass asked in
 * the background for next time. A slow Overpass never holds up the page.
 */
export function buildingsNow(map: MapConfig, now: number = Date.now()): BuildingsAnswer {
  if (memo && memo.until > now) return memo.answer;
  const stale = memo?.answer;
  if (!inflight) {
    inflight = loadBuildings(map, defaultFetcher, now).finally(() => {
      inflight = null;
    });
  }
  return stale ?? fallbackBuildings(map);
}
