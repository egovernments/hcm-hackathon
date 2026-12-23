/**
 * `GET /api/debug/hcm-raw?entity=…&limit=50&offset=0` — what HCM holds, as HCM
 * returns it. Read-only: one `_search` per request.
 */

import type { Request, Response } from 'express';

import { currentTenantId, loadTenantConfig } from '../../config';
import { isDastakRef, tenantBoundaryCode } from '../hcm';
import {
  ENTITY_SPECS,
  isDebugEntity,
  liveSearcher,
  recordsOf,
  safeLogDetail,
  type DebugEntity,
  type HcmSearcher,
} from './hcm-search';
import { LOOKUP_FAILED } from './check';

const MAX_LIMIT = 200;

export interface RawRow {
  id: string | null;
  clientReferenceId: string | null;
  /** Epoch ms, or null when the record carries no audit time. */
  createdTime: number | null;
  /** Name for individuals, status for tasks, and so on. */
  label: string;
  /** True for a record Dastak wrote (`dastak-` prefix). */
  dastak: boolean;
  /** The record exactly as HCM returned it. */
  record: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function createdTimeOf(record: Record<string, unknown>): number | null {
  for (const key of ['auditDetails', 'clientAuditDetails']) {
    const t = asRecord(record[key]).createdTime;
    if (typeof t === 'number') return t;
  }
  return null;
}

function labelOf(entity: DebugEntity, record: Record<string, unknown>): string {
  switch (entity) {
    case 'individual': {
      const name = asRecord(record.name);
      return [name.givenName, name.familyName].filter((p) => typeof p === 'string' && p).join(' ');
    }
    case 'household':
      return `${record.memberCount ?? '?'} members`;
    case 'member':
      return record.isHeadOfHousehold ? 'head of household' : 'member';
    case 'task':
      return typeof record.status === 'string' ? record.status : '';
    case 'referral':
      return typeof record.symptom === 'string' ? record.symptom : '';
    case 'beneficiary':
      return typeof record.beneficiaryClientReferenceId === 'string' ? record.beneficiaryClientReferenceId : '';
  }
}

/** Most records pulled for one entity. Beyond this `capped` is true and the total is a floor. */
const SCOPE_CAP = 1000;
const HCM_PAGE = 100;
/** Ids per request when walking household → member → individual. */
const ID_CHUNK = 50;
/** A page click and the six counts at the top share one pull. */
const CACHE_MS = 10_000;

interface Scoped {
  records: Array<Record<string, unknown>>;
  capped: boolean;
}

const cache = new WeakMap<HcmSearcher, Map<DebugEntity, { at: number; value: Promise<Scoped> }>>();

/** One search, walked page by page until HCM has no more or the cap is reached. */
async function pageAll(
  hcm: HcmSearcher,
  entity: DebugEntity,
  criteria: Record<string, unknown>,
): Promise<Scoped> {
  const spec = ENTITY_SPECS[entity];
  const records: Array<Record<string, unknown>> = [];
  for (let offset = 0; records.length < SCOPE_CAP; offset += HCM_PAGE) {
    const body = await hcm.rawPost<unknown>(
      spec.path,
      { [spec.bodyKey]: criteria },
      `raw ${entity}`,
      { tenantId: hcm.tenantId, limit: HCM_PAGE, offset, includeDeleted: false },
    );
    const page = recordsOf(body, entity);
    records.push(...page);
    const total = asRecord(body).TotalCount;
    if (page.length < HCM_PAGE || (typeof total === 'number' && offset + HCM_PAGE >= total)) {
      return { records, capped: false };
    }
  }
  return { records: records.slice(0, SCOPE_CAP), capped: true };
}

async function inChunks(
  hcm: HcmSearcher,
  entity: DebugEntity,
  field: string,
  ids: string[],
): Promise<Scoped> {
  const records: Array<Record<string, unknown>> = [];
  let capped = false;
  for (let i = 0; i < ids.length && records.length < SCOPE_CAP; i += ID_CHUNK) {
    const part = await pageAll(hcm, entity, { [field]: ids.slice(i, i + ID_CHUNK) });
    records.push(...part.records);
    capped ||= part.capped;
  }
  return { records, capped: capped || records.length >= SCOPE_CAP };
}

const idsOf = (records: Array<Record<string, unknown>>, key: string): string[] => [
  ...new Set(records.map((r) => r[key]).filter((v): v is string => typeof v === 'string')),
];

/**
 * Everything of one entity that belongs to Dastak's campaign.
 *
 * What the sandbox allows (probed live, 23 Dec 2026):
 * - **Task and beneficiary** filter on `projectId` (the Community project in
 *   `config/tenants/kb.json`).
 * - **Referral** filters on `projectId`, as a string, not an array.
 * - **Household** filters on `boundaryCode`, the campaign's leaf boundary.
 * - **Member and individual have no project or boundary filter**, and unfiltered
 *   they are millions of other teams' rows. They are reached through the
 *   households above: members by `householdId`, individuals by `id`.
 *
 * Every search ignores `sortBy`, and the default order differs by entity
 * (household, task and beneficiary oldest first; individual and referral
 * newest first). So nothing here trusts HCM's order: the scoped set is pulled
 * whole (it is tens of records) and sorted by `createdTime` here.
 */
function scopedRecords(hcm: HcmSearcher, entity: DebugEntity): Promise<Scoped> {
  const config = loadTenantConfig();
  switch (entity) {
    case 'task':
    case 'beneficiary':
      return pageAll(hcm, entity, { projectId: [config.projectId] });
    case 'referral':
      return pageAll(hcm, entity, { projectId: config.projectId });
    case 'household': {
      // Never search households unfiltered: tenant kb holds over a million.
      const boundaryCode = tenantBoundaryCode(currentTenantId());
      if (!boundaryCode) return Promise.reject(new Error('no boundaryCode configured'));
      return pageAll(hcm, entity, { boundaryCode });
    }
    case 'member':
      return scopedRecords(hcm, 'household').then((hh) =>
        inChunks(hcm, 'member', 'householdId', idsOf(hh.records, 'id')).then((m) => ({
          records: m.records,
          capped: m.capped || hh.capped,
        })),
      );
    case 'individual':
      return scopedRecords(hcm, 'member').then((m) =>
        inChunks(hcm, 'individual', 'id', idsOf(m.records, 'individualId')).then((i) => ({
          records: i.records,
          capped: i.capped || m.capped,
        })),
      );
  }
}

function scoped(hcm: HcmSearcher, entity: DebugEntity): Promise<Scoped> {
  let perClient = cache.get(hcm);
  if (!perClient) cache.set(hcm, (perClient = new Map()));
  const hit = perClient.get(entity);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = scopedRecords(hcm, entity);
  perClient.set(entity, { at: Date.now(), value });
  // A failure must not be served again for ten seconds.
  value.catch(() => perClient.delete(entity));
  return value;
}

export interface RawPage {
  entity: DebugEntity;
  limit: number;
  offset: number;
  /** Records of this entity in Dastak's campaign. A floor when `capped`. */
  total: number;
  capped: boolean;
  rows: RawRow[];
}

export async function searchRaw(
  hcm: HcmSearcher,
  entity: DebugEntity,
  limit: number,
  offset: number,
): Promise<RawPage> {
  const { records, capped } = await scoped(hcm, entity);
  const rows = records.map((record): RawRow => {
    const clientReferenceId = typeof record.clientReferenceId === 'string' ? record.clientReferenceId : null;
    return {
      id: typeof record.id === 'string' ? record.id : null,
      clientReferenceId,
      createdTime: createdTimeOf(record),
      label: labelOf(entity, record),
      dastak: isDastakRef(clientReferenceId),
      record,
    };
  });
  rows.sort((a, b) => (b.createdTime ?? 0) - (a.createdTime ?? 0));
  return { entity, limit, offset, total: rows.length, capped, rows: rows.slice(offset, offset + limit) };
}

export function rawHandler(searcher: () => HcmSearcher | null = liveSearcher) {
  return async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const entity = req.query.entity;
    if (!isDebugEntity(entity)) {
      res.status(400).json({ error: 'entity must be one of household, individual, member, beneficiary, task, referral' });
      return;
    }
    const rawLimit = Number(req.query.limit ?? 50);
    const rawOffset = Number(req.query.offset ?? 0);
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, MAX_LIMIT) : 50;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const hcm = searcher();
    if (!hcm) {
      res.status(503).json({ error: LOOKUP_FAILED });
      return;
    }
    try {
      res.json(await searchRaw(hcm, entity, limit, offset));
    } catch (err) {
      console.error(`hcm-raw ${entity}: ${safeLogDetail(err)}`);
      res.status(502).json({ error: LOOKUP_FAILED });
    }
  };
}
