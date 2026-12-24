/**
 * Visit evidence in Dastak's own record: a `visit_evidence` table beside
 * `visits`, in the same store and with the same trade-offs (see
 * `server/db/backend.ts`: the team Postgres when `TEAMDB_URL` is set, else
 * the SQLite file; a store that will not open is reported, never thrown).
 *
 * One row per visit. Each analyse, confirm or skip folds into it.
 */

import { openStore, registerSchema, safeReason } from '../db/backend';
import { loadSupervisorConfig, localDay } from './config';
import { mergeEvidence, type VisitEvidence } from './evidence';

/** The same columns on SQLite and Postgres. */
export const EVIDENCE_SCHEMA = `
  create table if not exists visit_evidence (
    visit_id       text primary key,
    day            text not null,
    stage          text not null,
    updated_at     text not null,
    evidence_json  text not null
  );
  create index if not exists visit_evidence_day on visit_evidence (day);
`;

registerSchema({ name: 'visit_evidence', sql: () => EVIDENCE_SCHEMA });

/** The day a visit belongs to: when it started, else when it ended, in the configured zone. */
export function dayOf(evidence: VisitEvidence, timezone: string): string {
  return localDay(evidence.startedAt ?? evidence.endedAt ?? evidence.updatedAt, timezone);
}

export async function getEvidence(visitId: string): Promise<VisitEvidence | null> {
  const db = await openStore();
  if (!db) return null;
  try {
    const row = await db.get<{ evidence_json: string }>(
      'select evidence_json from visit_evidence where visit_id = ?',
      [visitId],
    );
    return row ? (JSON.parse(row.evidence_json) as VisitEvidence) : null;
  } catch (err) {
    console.error(`visit evidence not read (${safeReason(err)})`);
    return null;
  }
}

/**
 * Merge and save. Returns the record as stored, or null when the store is
 * unavailable. Never throws: evidence must not stop a visit being filed.
 */
export async function saveEvidence(evidence: VisitEvidence): Promise<VisitEvidence | null> {
  try {
    const db = await openStore();
    if (!db) return null;
    const merged = mergeEvidence(await getEvidence(evidence.visitId), evidence);
    const { timezone } = loadSupervisorConfig();
    await db.run(
      `insert into visit_evidence (visit_id, day, stage, updated_at, evidence_json)
       values (?,?,?,?,?)
       on conflict(visit_id) do update set
         day=excluded.day, stage=excluded.stage, updated_at=excluded.updated_at,
         evidence_json=excluded.evidence_json`,
      [merged.visitId, dayOf(merged, timezone), merged.stage, merged.updatedAt, JSON.stringify(merged)],
    );
    return merged;
  } catch (err) {
    // The code only: it never carries a field value.
    console.error(`visit evidence not saved (${safeReason(err)})`);
    return null;
  }
}

/** Every visit on the given days (YYYY-MM-DD), oldest first. */
export async function evidenceOnDays(days: string[]): Promise<VisitEvidence[]> {
  if (days.length === 0) return [];
  const db = await openStore();
  if (!db) return [];
  try {
    const rows = await db.all<{ evidence_json: string }>(
      `select evidence_json from visit_evidence where day in (${days.map(() => '?').join(',')})`,
      days,
    );
    return rows
      .map((row) => JSON.parse(row.evidence_json) as VisitEvidence)
      .sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  } catch (err) {
    console.error(`visit evidence not read (${safeReason(err)})`);
    return [];
  }
}

/** The instant a visit is listed at. */
export function timeOf(evidence: VisitEvidence): string {
  return evidence.startedAt ?? evidence.endedAt ?? evidence.updatedAt;
}
