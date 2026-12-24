/* One open report: its parts, who gets it and when, which part is chosen, and the way back. Setup, the editor on the page, the chat and sending all work on this
   one state. No page and no network here, so that it can be tested alone. Every function returns a new state, or the same one when nothing changed. */
import { alike, run, type Op } from "../ops.ts";
import type { Spec } from "../types";

export type When = { type: "daily" | "weekly" | "campaign_days" | "end_of_cycle" | "monthly" | "condition" | "once"; date?: string; time: string; weekday?: string; monthDay?: number | "last"; endsOn?: string; range?: { last: number } };
/** Who gets it, when, for which days and as what. `yes`: the texts partners may read. */
export type Plan = { to: string[]; partner: boolean; yes: string[]; last: number; when: When; formats: string[] };
/** The version in the sharing service that this one started from. */
export type Kept = { id: string; version: number };
/** What a step changed: the report before it, and those fields of the plan that it changed too. */
type Step = { spec: Spec; plan?: Partial<Plan> };
export type State = { spec: Spec; plan: Plan; saved: Kept | null; sel: string | null; past: Step[]; later: Step[]; /** What the saved version holds. */ kept: { spec: Spec; plan: Plan } };

export const STEPS = 30;
export const open = (spec: Spec, plan: Plan, saved: Kept | null = null): State => ({ spec, plan, saved, sel: null, past: [], later: [], kept: { spec, plan } });

const has = (spec: Spec, id: string | null) => id !== null && spec.sections.some((x) => x.id === id);
const chosen = (s: State): State => (s.sel === null || has(s.spec, s.sel) ? s : { ...s, sel: null });
/** The same fields as in `of`, as they are in the plan now. */
const same = (plan: Plan, of: Partial<Plan>): Partial<Plan> => Object.fromEntries((Object.keys(of) as (keyof Plan)[]).map((k) => [k, plan[k]]));

/** One change, one step back. `plan`: fields of the plan that change in the same step, as when the chat fills in both. */
export function change(s: State, spec: Spec, plan?: Partial<Plan>): State {
  const moved = plan && !alike(same(s.plan, plan), plan) ? plan : undefined;
  if (spec === s.spec && !moved) return s;
  return chosen({ ...s, spec, plan: moved ? { ...s.plan, ...moved } : s.plan, past: [...s.past, { spec: s.spec, ...(moved && { plan: same(s.plan, moved) }) }].slice(-STEPS), later: [] });
}
/** A named change: by hand, by keyboard, from the list or from the chat. */
export const act = (s: State, o: Op): State => change(s, run(s.spec, o));
/** Settings clicked by hand are no step: Undo is for the report, and must not take back who gets it without a word. */
export const setPlan = (s: State, plan: Partial<Plan>): State => ({ ...s, plan: { ...s.plan, ...plan } });
export const pick = (s: State, id: string | null): State => (id === s.sel ? s : { ...s, sel: has(s.spec, id) ? id : null });

function back(s: State, from: "past" | "later", to: "past" | "later"): State {
  const step = s[from].at(-1); if (!step) return s;
  return chosen({ ...s, spec: step.spec, plan: step.plan ? { ...s.plan, ...step.plan } : s.plan, [from]: s[from].slice(0, -1), [to]: [...s[to], { spec: s.spec, ...(step.plan && { plan: same(s.plan, step.plan) }) }] });
}
export const undo = (s: State) => back(s, "past", "later");
export const redo = (s: State) => back(s, "later", "past");

/** What the sharing service has now. `sent` is what was handed to it: changes made while it was saving stay unsaved. */
export const keptAs = (s: State, saved: Kept, sent: { spec: Spec; plan?: Plan }): State => ({ ...s, saved, kept: { spec: sent.spec, plan: sent.plan ?? s.kept.plan } });
export const specChanged = (s: State) => !alike(s.spec, s.kept.spec);
export const planChanged = (s: State) => !alike(s.plan, s.kept.plan);
export const unsaved = (s: State) => specChanged(s) || planChanged(s);
