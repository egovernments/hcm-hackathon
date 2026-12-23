/**
 * Visit evidence in Dastak's own record: a `visit_evidence` table beside
 * `visits`, in the same SQLite file and with the same trade-offs (see
 * `server/db/visits.ts`: it is lost on redeploy, and a store that will not
 * open is reported, never thrown).
 *
 * One row per visit. Each analyse, confirm or skip folds into it.
 */

import { openVisitStore } from '../db/visits';
import { loadSupervisorConfig, localDay } from './config';
import { mergeEvidence, type VisitEvidence } from './evidence';

const SCHEMA = `
  create table if not exists visit_evidence (
    visit_id       text primary key,
    day            text not null,
    stage          text not null,
    updated_at     text not null,
    evidence_json  text not null
  );
  create index if not exists visit_evidence_day on visit_evidence (day);
`;

type Store = NonNullable<ReturnType<typeof openVisitStore>>;

let ready: Store | null = null;

function store(): Store | null {
  const db = openVisitStore();
  if (!db) return null;
  if (ready !== db) {
    db.exec(SCHEMA);
    ready = db;
  }
  return db;
}

/** The day a visit belongs to: when it started, else when it ended, in the configured zone. */
export function dayOf(evidence: VisitEvidence, timezone: string): string {
  return localDay(evidence.startedAt ?? evidence.endedAt ?? evidence.updatedAt, timezone);
}

export function getEvidence(visitId: string): VisitEvidence | null {
  const db = store();
  if (!db) return null;
  const row = db.prepare('select evidence_json from visit_evidence where visit_id = ?').get(visitId) as
    | { evidence_json: string }
    | undefined;
  return row ? (JSON.parse(row.evidence_json) as VisitEvidence) : null;
}

/**
 * Merge and save. Returns the record as stored, or null when the store is
 * unavailable. Never throws: evidence must not stop a visit being filed.
 */
export function saveEvidence(evidence: VisitEvidence): VisitEvidence | null {
  try {
    const db = store();
    if (!db) return null;
    const merged = mergeEvidence(getEvidence(evidence.visitId), evidence);
    const { timezone } = loadSupervisorConfig();
    db.prepare(
      `insert into visit_evidence (visit_id, day, stage, updated_at, evidence_json)
       values (?,?,?,?,?)
       on conflict(visit_id) do update set
         day=excluded.day, stage=excluded.stage, updated_at=excluded.updated_at,
         evidence_json=excluded.evidence_json`,
    ).run(merged.visitId, dayOf(merged, timezone), merged.stage, merged.updatedAt, JSON.stringify(merged));
    return merged;
  } catch (err) {
    // The message only: it never carries a field value.
    console.error('visit evidence not saved:', err instanceof Error ? err.message : 'unknown error');
    return null;
  }
}

/** Every visit on the given days (YYYY-MM-DD), oldest first. */
export function evidenceOnDays(days: string[]): VisitEvidence[] {
  const db = store();
  if (!db || days.length === 0) return [];
  const rows = db
    .prepare(
      `select evidence_json from visit_evidence where day in (${days.map(() => '?').join(',')})`,
    )
    .all(...days) as Array<{ evidence_json: string }>;
  return rows
    .map((row) => JSON.parse(row.evidence_json) as VisitEvidence)
    .sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
}

/** The instant a visit is listed at. */
export function timeOf(evidence: VisitEvidence): string {
  return evidence.startedAt ?? evidence.endedAt ?? evidence.updatedAt;
}
