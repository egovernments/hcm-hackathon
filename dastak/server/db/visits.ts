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
 * ## It is lost on redeploy, and that is not fine
 *
 * `hack-deploy` replaces the container, and the container is where this file
 * lives (`specs/sandbox-deploy.md` §6: "Data a service stores in its container
 * … is lost when the service is deployed again"). `DATABASE_URL` is read-only,
 * so there is nowhere else to put it today. **Everything above is therefore
 * lost on every redeploy**, while the HCM records survive — so after a
 * redeploy the campaign still knows a child was refused, and no longer knows
 * why. `DASTAK_DB_PATH` points this at a mounted volume the day there is one;
 * that is the whole fix and it needs one line.
 *
 * No frame is ever stored here. Images of real doorways and real children go
 * to the brain and nowhere else — not to disk, not to a log.
 */

import fs from 'node:fs';
import path from 'node:path';

import type { SkipRecord, VisitCapture, VisitResult } from '../../contracts';
import { SICK_CHILD_DOSED, sickChildrenDosed } from '../brain/breach';
import { clientRef, REF_SUFFIX } from '../hcm/refs';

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
// Where the file lives
// ---------------------------------------------------------------------------

/**
 * The SQLite file.
 *
 * It must sit somewhere writable. The container runs as the unprivileged
 * `node` user with the app tree copied read-ish, so the default is `/tmp`
 * rather than the app directory — a store that cannot be opened at boot is a
 * worse failure than one that is wiped on redeploy, because it is silent.
 */
export function visitStorePath(): string {
  return process.env.DASTAK_DB_PATH ?? path.join(process.env.TMPDIR ?? '/tmp', 'dastak-visits.sqlite');
}

const SCHEMA = `
  create table if not exists visits (
    visit_id            text primary key,
    kind                text not null,
    worker_id           text not null default '',
    recorded_at         text not null,
    lat                 real,
    lng                 real,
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

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

interface SqliteLike {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  close(): void;
}

let db: SqliteLike | null = null;
let openError: string | null = null;

/**
 * Open the store, once.
 *
 * `node:sqlite` ships with Node and needs no native build, which is why it is
 * used in preference to `better-sqlite3`: a compiler in the runtime image is a
 * much bigger change than a store. It is still marked experimental, and it is
 * absent before Node 22, so a failure to load is reported and swallowed rather
 * than thrown — losing Dastak's own record is bad, but refusing to file a
 * visit to HCM because a local file would not open is worse.
 */
export function openVisitStore(): SqliteLike | null {
  if (db) return db;
  if (openError) return null;

  try {
    // Required lazily: on a runtime without node:sqlite this must degrade, not
    // crash the process at import time.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (path: string) => SqliteLike;
    };
    const file = visitStorePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const opened = new DatabaseSync(file);
    opened.exec(SCHEMA);
    // A file made before breaches were kept has no column for them.
    const columns = opened.prepare('pragma table_info(visits)').all() as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'sop_breaches_json')) {
      opened.exec("alter table visits add column sop_breaches_json text not null default '[]'");
    }
    if (!columns.some((c) => c.name === 'sent_refs_json')) {
      opened.exec("alter table visits add column sent_refs_json text not null default '{}'");
    }
    db = opened;
    return db;
  } catch (err) {
    openError = err instanceof Error ? err.message : String(err);
    console.error(`dastak visit store unavailable (${openError}); visits are filed to HCM anyway`);
    return null;
  }
}

/** Why the store is unavailable, or null when it is fine. `/api/health` reports this. */
export function visitStoreError(): string | null {
  // Opens it if nothing has yet, so the first caller is as often a health
  // check as a visit, and either way the answer is the same.
  openVisitStore();
  return openError;
}

/** Test seam — a second open in-process would otherwise reuse the first file. */
export function closeVisitStore(): void {
  db?.close();
  db = null;
  openError = null;
}

/**
 * Save a visit, replacing any earlier record for the same `visitId`.
 *
 * Replace rather than insert, for the same reason the HCM writes are
 * idempotent: a resend is the normal case on a field network, and the second
 * attempt carries the more complete result.
 *
 * Returns false when the store could not be opened. The caller files to HCM
 * either way — the HCM record is the one the campaign is counted from.
 */
export function saveVisit(record: StoredVisit): boolean {
  const store = openVisitStore();
  if (!store) return false;

  store
    .prepare(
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
    )
    .run(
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
    );
  return true;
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
export function getVisit(visitId: string): StoredVisit | null {
  const store = openVisitStore();
  if (!store) return null;
  const row = store.prepare('select * from visits where visit_id = ?').get(visitId) as
    | VisitRow
    | undefined;
  return row ? toStored(row) : null;
}

/** The most recent visits, newest first. For the report and for a redeploy audit. */
export function recentVisits(limit = 50): StoredVisit[] {
  const store = openVisitStore();
  if (!store) return [];
  return (
    store.prepare('select * from visits order by recorded_at desc limit ?').all(limit) as VisitRow[]
  ).map(toStored);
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
