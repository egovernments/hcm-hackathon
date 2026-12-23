/**
 * Read-only HCM searches for the HCM check page.
 *
 * Reuses the one `LiveHcmClient` — its token, its `RequestInfo`, its timeouts
 * and its error handling — through `rawPost`. There is no second login path.
 * Only `_search` endpoints appear in this file.
 *
 * Nothing here lets an HCM error body or token out: a failed call is reported
 * to the caller as `lookup failed`, and the log line is the step and status
 * only (`HcmError.message` can quote the response body).
 */

import { currentTenantId } from '../../config';
import { HcmError, HCM_PATHS, LiveHcmClient, getHcmClient } from '../hcm';

/** The one capability the debug routes need from the HCM client. */
export interface HcmSearcher {
  rawPost<T>(
    path: string,
    entity: Record<string, unknown>,
    step: string,
    params?: Record<string, string | number | boolean>,
  ): Promise<T>;
  tenantId: string;
}

export const DEBUG_ENTITIES = [
  'household',
  'individual',
  'member',
  'beneficiary',
  'task',
  'referral',
] as const;
export type DebugEntity = (typeof DEBUG_ENTITIES)[number];

interface EntitySpec {
  path: string;
  /** The criteria object's key in the request body. */
  bodyKey: string;
  /** Where the records sit in the response, in the order to try. */
  responseKeys: string[];
}

/**
 * Paths and keys are the ones `live.ts` already uses in `findVisit`. Closed
 * households have no endpoint of their own: they are tasks with status
 * `CLOSED_HOUSEHOLD`, found by the task search.
 */
export const ENTITY_SPECS: Record<DebugEntity, EntitySpec> = {
  household: { path: HCM_PATHS.householdSearch, bodyKey: 'Household', responseKeys: ['Households', 'Household'] },
  individual: { path: HCM_PATHS.individualSearch, bodyKey: 'Individual', responseKeys: ['Individual', 'Individuals'] },
  member: { path: HCM_PATHS.memberSearch, bodyKey: 'HouseholdMember', responseKeys: ['HouseholdMembers', 'HouseholdMember'] },
  beneficiary: { path: HCM_PATHS.beneficiarySearch, bodyKey: 'ProjectBeneficiary', responseKeys: ['ProjectBeneficiaries', 'ProjectBeneficiary'] },
  task: { path: HCM_PATHS.taskSearch, bodyKey: 'Task', responseKeys: ['Tasks', 'Task'] },
  referral: { path: HCM_PATHS.referralSearch, bodyKey: 'HFReferral', responseKeys: ['HFReferrals', 'HFReferral'] },
};

export function isDebugEntity(value: unknown): value is DebugEntity {
  return typeof value === 'string' && (DEBUG_ENTITIES as readonly string[]).includes(value);
}

/** The live client, or null on a fixture run (no HCM to look at). */
export function liveSearcher(): HcmSearcher | null {
  const client = getHcmClient();
  if (!(client instanceof LiveHcmClient)) return null;
  return {
    rawPost: (path, entity, step, params) => client.rawPost(path, entity, step, params),
    tenantId: currentTenantId(),
  };
}

export function recordsOf(body: unknown, entity: DebugEntity): Array<Record<string, unknown>> {
  const record = body as Record<string, unknown> | null;
  if (!record) return [];
  for (const key of ENTITY_SPECS[entity].responseKeys) {
    const value = record[key];
    if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  }
  return [];
}

/** What a failed call may say in the server log: the step and status, never a body. */
export function safeLogDetail(err: unknown): string {
  if (err instanceof HcmError) {
    return err.httpStatus === undefined
      ? `${err.step}: no response`
      : `${err.step}: HTTP ${err.httpStatus}${err.code ? ` ${err.code}` : ''}`;
  }
  return 'unexpected error';
}
