/**
 * `GET /api/debug/hcm-check?limit=20` — did the visits Dastak pushed land in HCM?
 *
 * For the last N visits in Dastak's own record, looks up every
 * `clientReferenceId` it sent (`StoredVisit.sentRefs`, kept at push time) with
 * the HCM search APIs, one search per entity for all visits together, and says
 * which were found. Read-only.
 */

import type { Request, Response } from 'express';

import { recentVisits, SENT_ENTITIES, type SentEntity, type StoredVisit } from '../db/visits';
import {
  ENTITY_SPECS,
  liveSearcher,
  recordsOf,
  safeLogDetail,
  type HcmSearcher,
} from './hcm-search';

export const LOOKUP_FAILED = 'lookup failed';
const MAX_VISITS = 100;
/** References per search call; HCM's `limit` must cover them all. */
const CHUNK = 50;

export interface CheckedRef {
  clientReferenceId: string;
  found: boolean;
  hcmId: string | null;
  /** Tasks only: `ADMINISTRATION_SUCCESS`, `CLOSED_HOUSEHOLD`, … */
  status?: string;
}

export interface CheckedEntity {
  /** True when the search itself failed, so `found` on the records means nothing. */
  lookupFailed: boolean;
  records: CheckedRef[];
}

export interface CheckedVisit {
  visitId: string;
  /** ISO time Dastak filed it. */
  time: string;
  kind: 'visit' | 'skip';
  scenario: string | null;
  /** Every expected record found. False when anything is missing or a lookup failed. */
  allFound: boolean;
  entities: Record<SentEntity, CheckedEntity>;
}

/** The references to look up: what was sent, or for an older row, what HCM acknowledged. */
export function expectedRefs(visit: StoredVisit): Record<SentEntity, string[]> {
  const out = Object.fromEntries(SENT_ENTITIES.map((e) => [e, [] as string[]])) as Record<SentEntity, string[]>;
  const sent = SENT_ENTITIES.some((e) => visit.sentRefs?.[e]?.length);
  if (sent) {
    for (const e of SENT_ENTITIES) out[e] = [...(visit.sentRefs[e] ?? [])];
    return out;
  }
  // Rows filed before sent refs were kept: classify acknowledged refs by suffix.
  for (const ref of Object.keys(visit.hcmRefs)) {
    const suffix = ref.slice(ref.lastIndexOf('-') + 1);
    const entity: SentEntity | null =
      suffix === 'hh' ? 'household'
      : /^i\d+$/.test(suffix) ? 'individual'
      : /^m\d+$/.test(suffix) ? 'member'
      : /^pb\d+$/.test(suffix) ? 'beneficiary'
      : /^pt\d+$/.test(suffix) ? 'task'
      : /^r\d+$/.test(suffix) ? 'referral'
      : null;
    if (entity) out[entity].push(ref);
  }
  return out;
}

interface Found {
  id: string | null;
  status?: string;
}

/** One entity, every reference of every visit, in as few searches as fit. */
async function lookup(
  hcm: HcmSearcher,
  entity: SentEntity,
  refs: string[],
): Promise<Map<string, Found> | null> {
  const found = new Map<string, Found>();
  const unique = [...new Set(refs)];
  const spec = ENTITY_SPECS[entity];
  try {
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunk = unique.slice(i, i + CHUNK);
      const body = await hcm.rawPost<unknown>(
        spec.path,
        { [spec.bodyKey]: { clientReferenceId: chunk } },
        `check ${entity}`,
        { tenantId: hcm.tenantId, limit: chunk.length, offset: 0, includeDeleted: false },
      );
      for (const record of recordsOf(body, entity)) {
        const ref = typeof record.clientReferenceId === 'string' ? record.clientReferenceId : '';
        if (!ref) continue;
        found.set(ref, {
          id: typeof record.id === 'string' ? record.id : null,
          ...(entity === 'task' && typeof record.status === 'string' ? { status: record.status } : {}),
        });
      }
    }
    return found;
  } catch (err) {
    console.error(`hcm-check ${entity}: ${safeLogDetail(err)}`);
    return null;
  }
}

export async function checkVisits(hcm: HcmSearcher, visits: StoredVisit[]): Promise<CheckedVisit[]> {
  const expected = visits.map(expectedRefs);

  const results = new Map<SentEntity, Map<string, Found> | null>();
  await Promise.all(
    SENT_ENTITIES.map(async (entity) => {
      const refs = expected.flatMap((e) => e[entity]);
      results.set(entity, refs.length ? await lookup(hcm, entity, refs) : new Map());
    }),
  );

  return visits.map((visit, index) => {
    const entities = {} as Record<SentEntity, CheckedEntity>;
    let allFound = true;
    for (const entity of SENT_ENTITIES) {
      const hits = results.get(entity) ?? null;
      const records = expected[index]![entity].map((ref): CheckedRef => {
        const hit = hits?.get(ref);
        return {
          clientReferenceId: ref,
          found: Boolean(hit),
          hcmId: hit?.id ?? null,
          ...(hit?.status ? { status: hit.status } : {}),
        };
      });
      entities[entity] = { lookupFailed: hits === null, records };
      if (hits === null || records.some((r) => !r.found)) allFound = false;
    }
    return {
      visitId: visit.visitId,
      time: visit.recordedAt,
      kind: visit.kind,
      scenario: visit.scenarioId,
      allFound,
      entities,
    };
  });
}

export interface CheckDeps {
  searcher: () => HcmSearcher | null;
  visits: (limit: number) => StoredVisit[] | Promise<StoredVisit[]>;
}

export const defaultCheckDeps: CheckDeps = { searcher: liveSearcher, visits: recentVisits };

export function checkHandler(deps: CheckDeps = defaultCheckDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const raw = Number(req.query.limit ?? 20);
    const limit = Number.isInteger(raw) && raw >= 1 ? Math.min(raw, MAX_VISITS) : 20;

    const hcm = deps.searcher();
    if (!hcm) {
      res.status(503).json({ error: LOOKUP_FAILED });
      return;
    }
    try {
      res.json({ visits: await checkVisits(hcm, await deps.visits(limit)) });
    } catch (err) {
      console.error(`hcm-check: ${safeLogDetail(err)}`);
      res.status(502).json({ error: LOOKUP_FAILED });
    }
  };
}
