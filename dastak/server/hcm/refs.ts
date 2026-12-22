/**
 * `clientReferenceId` derivation.
 *
 * Every record Dastak writes to HCM carries one, and every one of them starts
 * `dastak-`. Two reasons, and both matter:
 *
 * 1. **The sandbox is shared.** The prefix is how anyone — us included — tells
 *    a Dastak record from another team's at a glance, and it is the only thing
 *    standing between us and touching somebody else's row.
 * 2. **Retries must not duplicate.** The id is derived deterministically from
 *    the `visitId`, so filing the same visit twice hits HCM's own
 *    `DUPLICATE_ENTITY` check rather than creating a second household.
 *
 * `clientReferenceId` is `@Size(2,64)` on `EgovOfflineModel`
 * (specs/SUMMARY.md section b), so the whole thing has a 64-character budget.
 * A bare UUID is 36, `dastak-` is 7, which leaves 21 for the suffix — ample,
 * but `clientRef` truncates rather than trusting that.
 */

/** Every Dastak record in the shared sandbox starts with this. */
export const DASTAK_PREFIX = 'dastak-';

/** `EgovOfflineModel.clientReferenceId` is `@Size(2,64)`. */
export const MAX_CLIENT_REFERENCE_ID = 64;

/**
 * `dastak-<visitId>-<suffix>`, capped at 64 characters.
 *
 * The visit id is truncated before the suffix rather than after, so the suffix
 * — which is what distinguishes the household from its head individual — can
 * never be the part that gets cut off.
 */
export function clientRef(visitId: string, suffix: string): string {
  const tail = suffix ? `-${suffix}` : '';
  const budget = MAX_CLIENT_REFERENCE_ID - DASTAK_PREFIX.length - tail.length;
  return `${DASTAK_PREFIX}${visitId.slice(0, Math.max(budget, 0))}${tail}`;
}

/** True for a record Dastak created. Used before anything is ever updated. */
export function isDastakRef(clientReferenceId: string | null | undefined): boolean {
  return typeof clientReferenceId === 'string' && clientReferenceId.startsWith(DASTAK_PREFIX);
}

/** The suffixes `writeVisit` uses, in the order it writes them. */
export const REF_SUFFIX = {
  household: 'hh',
  /** Individuals are numbered from 0 in the order the brain reported them. */
  individual: (index: number) => `i${index}`,
  member: (index: number) => `m${index}`,
  beneficiary: 'pb',
  task: 'pt',
  referral: (index: number) => `r${index}`,
} as const;
