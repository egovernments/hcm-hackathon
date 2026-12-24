/**
 * Dastak's own record — everything the campaign needs that HCM has no field
 * for.
 *
 * Four things, and none of them is an implementation detail:
 *
 * - **`refusalReason`** — the caregiver's own words for declining. HCM's
 *   "Unable to Deliver: refused" has no comment field, and the campaign
 *   configured none.
 * - **`recipientName`** — the adult who took the doses when the head was away.
 *   HCM has no field for a recipient at all.
 * - **The skip reason** — the closed-household outcome is enabled with no
 *   reasons, so "nobody home" and "they refused at the threshold" are the same
 *   record in HCM.
 * - **The SOP check** — whether the worker asked, watched and counselled. HCM's
 *   delivery checklist is not configurable; this is Dastak's whole point.
 *
 * The full `VisitResult` is kept alongside them, because the four above are
 * only meaningful next to the door they came from.
 *
 * ## Where it lives
 *
 * On the team's permanent Postgres when `TEAMDB_URL` is set (deployed), so it
 * survives a redeploy. Without it (laptop, tests) it is a SQLite file in the
 * container, which `hack-deploy` replaces — `DASTAK_DB_PATH` moves the file.
 * See `server/db/backend.ts`.
 *
 * No frame is ever stored here. Images of real doorways and real children go
 * to the brain and nowhere else — not to disk, not to a log.
 */

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import { SICK_CHILD_DOSED, sickChildrenDosed } from '../brain/breach';
import { distanceMetres } from '../hcm/geo';
import { clientRef, REF_SUFFIX } from '../hcm/refs';
import {
  closeStore,
  openStore,
  registerSchema,
  safeReason,
  sqlitePath,
  storeError,
  type BackendKind,
} from './backend';

// ---------------------------------------------------------------------------
// What is stored
// ---------------------------------------------------------------------------

/** One child's Dastak-only detail, pulled out of the delivery lines. */
export interface StoredChildDetail {
  individualIndex: number;
  name: string;
  status: string;
  product?: string;
  referralReason?: string;
  /** The caregiver's own words. HCM has no comment field for a refusal. */
  refusalReason?: string;
  /** The adult who received the doses. HCM has no field for a recipient. */
  recipientName?: string;
}

export interface StoredVisit {
  visitId: string;
  kind: 'visit' | 'skip';
  workerId: string;
  /** ISO 8601, when Dastak filed it — not when the door happened. */
  recordedAt: string;
  lat: number;
  lng: number;
  /** Null for a skip: a skipped door has no scenario, by definition. */
  scenarioId: string | null;
  hcmOutcome: string;
  /** Set only for a skip. `closed` or `refused`; never reaches HCM. */
  skipReason: string | null;
  /** The worker's own words for the skip. Never reaches HCM. */
  skipSpokenReason: string | null;
  headName: string;
  children: StoredChildDetail[];
  /** The SOP check. HCM's delivery checklist is not configurable. */
  sop: VisitResult['sop'];
  /** SOP breaches for the supervisor, for example "sick child dosed". */
  sopBreaches: string[];
  /** The whole result, so the four fields above keep their context. */
  result: VisitResult | null;
  /** What the write left behind in HCM, by `clientReferenceId`. */
  hcmRefs: Record<string, string>;
  /**
   * Every `clientReferenceId` this visit was pushed with, by entity, whether or
   * not HCM acknowledged it. `hcmRefs` only holds what came back, so a record
   * that never landed is absent from it; this is what the HCM check page looks
   * up to tell "never saved" from "saved". Empty for rows filed before it
   * existed.
   */
  sentRefs: SentRefs;
}

export const SENT_ENTITIES = [
  'household',
  'individual',
  'member',
  'beneficiary',
  'task',
  'referral',
] as const;
export type SentEntity = (typeof SENT_ENTITIES)[number];
export type SentRefs = Partial<Record<SentEntity, string[]>>;

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

/** The SQLite file, when `TEAMDB_URL` is unset. */
export function visitStorePath(): string {
  return sqlitePath();
}

/**
 * The same columns on both backends. Only the coordinate type differs:
 * Postgres `real` is four bytes, about seven digits, which rounds a longitude
 * like 77.61912 by a metre; `double precision` is what SQLite's `real` is.
 */
export function visitsSchema(kind: BackendKind): string {
  const coordinate = kind === 'postgres' ? 'double precision' : 'real';
  return `
  create table if not exists visits (
    visit_id            text primary key,
    kind                text not null,
    worker_id           text not null default '',
    recorded_at         text not null,
    lat                 ${coordinate},
    lng                 ${coordinate},
    scenario_id         text,
    hcm_outcome         text,
    skip_reason         text,
    skip_spoken_reason  text,
    head_name           text,
    children_json       text not null default '[]',
    sop_json            text not null default '[]',
    result_json         text,
    hcm_refs_json       text not null default '{}',
    sop_breaches_json   text not null default '[]',
    sent_refs_json      text not null default '{}'
  );
  create index if not exists visits_recorded_at on visits (recorded_at);
`;
}

registerSchema({
  name: 'visits',
  sql: visitsSchema,
  // A SQLite file made before breaches or sent refs were kept has no column
  // for them. The Postgres table was born with both.
  async migrate(store) {
    if (store.kind !== 'sqlite') return;
    const columns = await store.all<{ name: string }>('pragma table_info(visits)');
    if (!columns.some((c) => c.name === 'sop_breaches_json')) {
      await store.exec("alter table visits add column sop_breaches_json text not null default '[]'");
    }
    if (!columns.some((c) => c.name === 'sent_refs_json')) {
      await store.exec("alter table visits add column sent_refs_json text not null default '{}'");
    }
  },
});

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

/** The store with its tables, or null. See `server/db/backend.ts`. */
export const openVisitStore = openStore;

/** Why the store is unavailable, or null when it is fine. `/api/health` reports this. */
export const visitStoreError = storeError;

/** Test seam — a second open in-process would otherwise reuse the first file. */
export const closeVisitStore = closeStore;

/**
 * Save a visit, replacing any earlier record for the same `visitId`.
 *
 * Replace rather than insert, for the same reason the HCM writes are
 * idempotent: a resend is the normal case on a field network, and the second
 * attempt carries the more complete result.
 *
 * Returns false when the store could not be opened or the write failed. The
 * caller files to HCM either way — the HCM record is the one the campaign is
 * counted from.
 */
export async function saveVisit(record: StoredVisit): Promise<boolean> {
  const store = await openVisitStore();
  if (!store) return false;

  try {
    await store.run(
      `insert into visits (
         visit_id, kind, worker_id, recorded_at, lat, lng, scenario_id, hcm_outcome,
         skip_reason, skip_spoken_reason, head_name, children_json, sop_json,
         result_json, hcm_refs_json, sop_breaches_json, sent_refs_json
       ) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       on conflict(visit_id) do update set
         kind=excluded.kind, worker_id=excluded.worker_id,
         recorded_at=excluded.recorded_at, lat=excluded.lat, lng=excluded.lng,
         scenario_id=excluded.scenario_id, hcm_outcome=excluded.hcm_outcome,
         skip_reason=excluded.skip_reason,
         skip_spoken_reason=excluded.skip_spoken_reason,
         head_name=excluded.head_name, children_json=excluded.children_json,
         sop_json=excluded.sop_json, result_json=excluded.result_json,
         hcm_refs_json=excluded.hcm_refs_json,
         sop_breaches_json=excluded.sop_breaches_json,
         sent_refs_json=excluded.sent_refs_json`,
      [
        record.visitId,
        record.kind,
        record.workerId,
        record.recordedAt,
        record.lat,
        record.lng,
        record.scenarioId,
        record.hcmOutcome,
        record.skipReason,
        record.skipSpokenReason,
        record.headName,
        JSON.stringify(record.children),
        JSON.stringify(record.sop),
        record.result ? JSON.stringify(record.result) : null,
        JSON.stringify(record.hcmRefs),
        JSON.stringify(record.sopBreaches),
        JSON.stringify(record.sentRefs),
      ],
    );
    return true;
  } catch (err) {
    // The code only: a message can carry a value from the row.
    console.error(`visit record not saved (${safeReason(err)})`);
    return false;
  }
}

interface VisitRow {
  visit_id: string;
  kind: string;
  worker_id: string;
  recorded_at: string;
  lat: number | null;
  lng: number | null;
  scenario_id: string | null;
  hcm_outcome: string | null;
  skip_reason: string | null;
  skip_spoken_reason: string | null;
  head_name: string | null;
  children_json: string;
  sop_json: string;
  result_json: string | null;
  hcm_refs_json: string;
  sop_breaches_json: string;
  sent_refs_json: string;
}

function toStored(row: VisitRow): StoredVisit {
  return {
    visitId: row.visit_id,
    kind: row.kind === 'skip' ? 'skip' : 'visit',
    workerId: row.worker_id,
    recordedAt: row.recorded_at,
    lat: row.lat ?? 0,
    lng: row.lng ?? 0,
    scenarioId: row.scenario_id,
    hcmOutcome: row.hcm_outcome ?? '',
    skipReason: row.skip_reason,
    skipSpokenReason: row.skip_spoken_reason,
    headName: row.head_name ?? '',
    children: JSON.parse(row.children_json) as StoredChildDetail[],
    sop: JSON.parse(row.sop_json) as VisitResult['sop'],
    result: row.result_json ? (JSON.parse(row.result_json) as VisitResult) : null,
    hcmRefs: JSON.parse(row.hcm_refs_json) as Record<string, string>,
    sopBreaches: JSON.parse(row.sop_breaches_json) as string[],
    sentRefs: JSON.parse(row.sent_refs_json || '{}') as SentRefs,
  };
}

/** One visit by id, or null — including when the store could not be opened. */
export async function getVisit(visitId: string): Promise<StoredVisit | null> {
  const store = await openVisitStore();
  if (!store) return null;
  try {
    const row = await store.get<VisitRow>('select * from visits where visit_id = ?', [visitId]);
    return row ? toStored(row) : null;
  } catch (err) {
    console.error(`visit record not read (${safeReason(err)})`);
    return null;
  }
}

/** The most recent visits, newest first. For the report and for a redeploy audit. */
export async function recentVisits(limit = 50): Promise<StoredVisit[]> {
  const store = await openVisitStore();
  if (!store) return [];
  try {
    return (
      await store.all<VisitRow>('select * from visits order by recorded_at desc limit ?', [limit])
    ).map(toStored);
  } catch (err) {
    console.error(`visit records not read (${safeReason(err)})`);
    return [];
  }
}

/** A door Dastak filed recently, near a point. For the duplicate check. */
export interface RecordedDoor {
  visitId: string;
  /** The HCM household id, or '' when the write did not return one. */
  householdId: string;
  lat: number;
  lng: number;
  distanceM: number;
  recordedAt: string;
}

/**
 * Doors filed since `sinceIso` within `radiusM` of a point, closest first.
 *
 * The duplicate check's second source (#300). HCM's household search is the
 * first, and it sees doors filed by anyone; this one sees only Dastak's, but it
 * answers from the team database when HCM is slow or down, and it is written
 * the moment a save lands. Only position and ids are read: never a name.
 *
 * `recorded_at` is indexed, so the time window keeps this to the last few
 * hours' rows; the distance is measured here rather than in SQL so the same
 * query runs on SQLite and Postgres.
 */
export async function recentDoorsNear(
  lat: number,
  lng: number,
  radiusM: number,
  sinceIso: string,
  limit = 2000,
): Promise<RecordedDoor[]> {
  const store = await openVisitStore();
  if (!store) throw new Error('dastak record unavailable');
  const rows = await store.all<Pick<VisitRow, 'visit_id' | 'lat' | 'lng' | 'recorded_at' | 'hcm_refs_json'>>(
    `select visit_id, lat, lng, recorded_at, hcm_refs_json from visits
     where recorded_at >= ? order by recorded_at desc limit ?`,
    [sinceIso, limit],
  );
  const doors: RecordedDoor[] = [];
  for (const row of rows) {
    if (row.lat === null || row.lng === null) continue;
    // A phone with no fix files at 0,0; that is nowhere, not a door.
    if (row.lat === 0 && row.lng === 0) continue;
    const distanceM = distanceMetres(lat, lng, row.lat, row.lng);
    if (distanceM > radiusM) continue;
    doors.push({
      visitId: row.visit_id,
      householdId: householdIdIn(JSON.parse(row.hcm_refs_json || '{}') as Record<string, string>),
      lat: row.lat,
      lng: row.lng,
      distanceM,
      recordedAt: row.recorded_at,
    });
  }
  return doors.sort((a, b) => a.distanceM - b.distanceM);
}

/**
 * The household's HCM id among a visit's refs. On a revisit it is the first
 * visit's household, so the key is matched by suffix, not by this visit's id.
 */
function householdIdIn(refs: Record<string, string>): string {
  const suffix = `-${REF_SUFFIX.household}`;
  for (const [ref, id] of Object.entries(refs)) {
    if (ref.endsWith(suffix) && id) return id;
  }
  return '';
}

// ---------------------------------------------------------------------------
// Building a record from what the routes hold
// ---------------------------------------------------------------------------

/**
 * Pull the Dastak-only detail out of a visit.
 *
 * `refusalReason` and `recipientName` come off the per-child delivery lines
 * and go nowhere else — they are deliberately absent from the task's
 * `additionalFields`, because an HCM record is read by the whole campaign and
 * a caregiver's words about why they said no are not campaign-wide data.
 */
export function visitRecord(
  capture: VisitCapture,
  result: VisitResult,
  hcmRefs: Record<string, string>,
): StoredVisit {
  return {
    visitId: capture.visitId,
    kind: 'visit',
    workerId: capture.workerId,
    recordedAt: new Date().toISOString(),
    lat: result.household.lat,
    lng: result.household.lng,
    scenarioId: result.scenario.id,
    hcmOutcome: result.hcmOutcome,
    skipReason: null,
    skipSpokenReason: null,
    headName: result.household.headName,
    children: result.delivery.map((line) => ({
      individualIndex: line.individualIndex,
      name: result.individuals[line.individualIndex]?.name ?? '',
      status: line.status,
      ...(line.product ? { product: line.packGiven ?? line.product } : {}),
      ...(line.referralReason ? { referralReason: line.referralReason } : {}),
      ...(line.refusalReason ? { refusalReason: line.refusalReason } : {}),
      ...(line.recipientName ? { recipientName: line.recipientName } : {}),
    })),
    sop: result.sop,
    sopBreaches: sickChildrenDosed(result).length ? [SICK_CHILD_DOSED] : [],
    result,
    hcmRefs,
    sentRefs: visitSentRefs(capture.visitId, result),
  };
}

/** The same, for a skipped door. The reason is the only thing worth keeping. */
export function skipRecord(
  skip: SkipRecord,
  hcmRefs: Record<string, string>,
): StoredVisit {
  return {
    visitId: skip.visitId,
    kind: 'skip',
    workerId: skip.workerId ?? '',
    recordedAt: new Date().toISOString(),
    lat: skip.lat,
    lng: skip.lng,
    scenarioId: null,
    hcmOutcome: skip.hcmOutcome,
    skipReason: skip.reason,
    skipSpokenReason: skip.spokenReason,
    headName: skip.headName,
    children: [],
    sop: [],
    sopBreaches: [],
    result: null,
    hcmRefs,
    sentRefs: skipSentRefs(skip.visitId),
  };
}

// ---------------------------------------------------------------------------
// The references a push uses
// ---------------------------------------------------------------------------

/**
 * The `clientReferenceId`s `writeVisit` uses for a result, by the rules in
 * `server/hcm/NOTES.md`: every individual is a member; every child with a
 * delivery line other than `not_due` is a beneficiary; then a task, or for
 * `referred` a referral and no task. Refused/absent children with a reason are
 * not given a referral by `write.ts`, and are not expected here either.
 */
export function visitSentRefs(visitId: string, result: VisitResult): SentRefs {
  const indices = result.individuals.map((_, index) => index);
  const lines = result.delivery.filter((line) => line.status !== 'not_due');
  return {
    household: [clientRef(visitId, REF_SUFFIX.household)],
    individual: indices.map((i) => clientRef(visitId, REF_SUFFIX.individual(i))),
    member: indices.map((i) => clientRef(visitId, REF_SUFFIX.member(i))),
    beneficiary: lines.map((l) => clientRef(visitId, REF_SUFFIX.beneficiary(l.individualIndex))),
    task: lines
      .filter((l) => l.status !== 'referred')
      .map((l) => clientRef(visitId, REF_SUFFIX.task(l.individualIndex))),
    // A referral is written for `referred`, and also for a `delivered` child
    // who carries a referral reason (a sick child dosed anyway).
    referral: lines
      .filter((l) => l.status === 'referred' || (l.status === 'delivered' && l.referralReason))
      .map((l) => clientRef(visitId, REF_SUFFIX.referral(l.individualIndex))),
  };
}

/** A skip is five records: household, head, member, beneficiary, closed-household task. */
export function skipSentRefs(visitId: string): SentRefs {
  return {
    household: [clientRef(visitId, REF_SUFFIX.household)],
    individual: [clientRef(visitId, REF_SUFFIX.individual(0))],
    member: [clientRef(visitId, REF_SUFFIX.member(0))],
    beneficiary: [clientRef(visitId, REF_SUFFIX.beneficiary(0))],
    task: [clientRef(visitId, REF_SUFFIX.task(0))],
    referral: [],
  };
}
