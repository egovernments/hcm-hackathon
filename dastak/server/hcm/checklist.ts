/**
 * The campaign's checklist answers Dastak already holds, as task
 * `additionalFields` entries.
 *
 * The reference app stores each checklist answer on the child's task under
 * the question code (`ec1`, `ACTION1`, …), as text: a Yes/No answer as `YES`
 * or `NO`, a ticked checkbox as `true` (its transformer's fallback model,
 * `digit_data_converter/lib/src/transformer_service.dart`, `toString()` on
 * each unmapped form value). Dastak writes the same keys and values, in the
 * task create request itself: no extra HCM call.
 *
 * Which question comes from what is config (`config/hcm-fields/<sop>.json`,
 * `save`). Nothing is invented: a null or unknown answer is left out, and a
 * checkbox is only ever written as ticked.
 */

import type { VisitResult } from '../../contracts';
import { loadBrainConfig } from '../brain/config';
import { loadFieldRules, type Checklist } from '../debug/field-rules';

/** The answers for one child, by question code. */
export type ChecklistFields = Record<string, string>;

/** What the mapping needs to know about the visit, beyond the result. */
export interface ChecklistPlan {
  checklists: Checklist[];
  /** SOP item text → step ids (one text can be a step of several scenarios), to match a covered `SopCheck` by id. */
  sopIdsByItem: Map<string, string[]>;
}

function yesNo(value: unknown, invert = false): string | null {
  if (typeof value !== 'boolean') return null; // null, undefined, unknown: never saved
  return value !== invert ? 'YES' : 'NO';
}

/**
 * The checklist fields for one child's task.
 *
 * `dosed` is true only for a child whose task is a delivery: the delivery
 * checklist belongs to a dose given, the eligibility checklist to every child
 * with a task, since it is asked before the outcome.
 */
export function checklistFields(
  plan: ChecklistPlan,
  result: Pick<VisitResult, 'eligibility' | 'sop'>,
  individualIndex: number,
  dosed: boolean,
): ChecklistFields {
  // Read as a plain record so a field another session adds to the
  // eligibility entry (e.g. `spOrCtx28d`) is picked up without a code change.
  const eligibility = result.eligibility.find((e) => e.individualIndex === individualIndex) as
    | Record<string, unknown>
    | undefined;
  const covered = new Set(
    result.sop.filter((check) => check.status === 'covered').flatMap((check) => plan.sopIdsByItem.get(check.item) ?? []),
  );

  const out: ChecklistFields = {};
  for (const checklist of plan.checklists) {
    if (checklist.appliesTo === 'dosedChild' && !dosed) continue;
    for (const q of checklist.questions) {
      if (!q.save) continue;
      if (q.shownWhen && out[q.shownWhen.code] !== q.shownWhen.equals) continue;
      if (q.save.from) {
        const answer = yesNo(eligibility?.[q.save.from], q.save.invert);
        if (answer) out[q.code] = answer;
      } else if (q.save.whenSopCovered?.some((id) => covered.has(id))) {
        out[q.code] = 'true';
      }
    }
  }
  return out;
}

let cached: ChecklistPlan | null = null;

/** The current tenant's plan: its campaign checklists and its SOP step ids. */
export function loadChecklistPlan(): ChecklistPlan {
  if (cached) return cached;
  const sopIdsByItem = new Map<string, string[]>();
  for (const scenario of loadBrainConfig().sopScenarios) {
    for (const step of [...scenario.requiredActions, ...scenario.messages]) {
      sopIdsByItem.set(step.item, [...(sopIdsByItem.get(step.item) ?? []), step.id]);
    }
  }
  cached = { checklists: loadFieldRules().checklists, sopIdsByItem };
  return cached;
}
