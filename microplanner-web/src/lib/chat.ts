// The conversation about a plan: which of the changes in it can be made or taken back, and how they are written.
// No UI here.

import type { AssistantAnswer, ProposedChange, Proposal, Rate, RateChange, TotalChange, Turn } from "../api/types";
import { rateLabel } from "../labels";
import { formatAmount } from "./money";

/** The server takes this many earlier turns, and texts of these lengths. */
const REMEMBERED = 10;
const LONGEST_ANSWER = 4000;
const LONGEST_CHANGE = 1000;

export interface Exchange {
  question: string;
  answer: AssistantAnswer;
  /** The changes that were made when this was asked: the numbers of the answer hold only with exactly those. */
  basis: string[];
}

/** What became of the changes of a conversation, by {@link offerId}. */
export interface Decisions {
  /** In the order they were made. */
  made: string[];
  undone: string[];
}

export const NOTHING_DECIDED: Decisions = { made: [], undone: [] };

/**
 * - `open`: can be made.
 * - `made`: is in the plan, and the last one made: can be taken back.
 * - `kept`: is in the plan, below a later change.
 * - `outdated`: was worked out before or after another change; its totals are not right any more.
 */
export type OfferState = "open" | "made" | "kept" | "outdated";

export function offerId(exchange: number, proposal: number): string {
  return `${exchange}.${proposal}`;
}

export function offerState(id: string, basis: string[], { made }: Decisions): OfferState {
  if (made.includes(id)) return made.at(-1) === id ? "made" : "kept";
  return made.join() === basis.join() ? "open" : "outdated";
}

export function afterMaking(id: string, { made, undone }: Decisions): Decisions {
  return { made: [...made, id], undone: undone.filter((u) => u !== id) };
}

export function afterUndoing(id: string, { made, undone }: Decisions): Decisions {
  return { made: made.filter((m) => m !== id), undone: [...undone, id] };
}

/** The figures that make a proposal, or the ones that take it back. */
export function figuresOf(proposal: Proposal, take: "value" | "undo"): RateChange[] {
  return proposal.changes.map((c) => ({ key: c.key, location_id: c.location_id, value: c[take] }));
}

/** Are the plan's figures the ones the change starts from? They can be changed on other pages and by others. */
export function fits(rates: Rate[], proposal: Proposal, startsFrom: "before" | "value"): boolean {
  return proposal.changes.every((change) => {
    const figure = (location: string | null) =>
      rates.find((r) => r.key === change.key && r.location_id === location)?.value;
    const now = figure(change.location_id) ?? figure(null);
    return now !== undefined && Math.abs(now - change[startsFrom]) < 1e-6;
  });
}

/** "10% more nets in HA Beta", "Distribution days: 8 → 5". */
export function proposalWords({ changes }: Proposal, currency: string | null): string[] {
  const forAll = changes.filter((c) => c.area === null && c.more_nets_percent !== null);
  const isSaidAlready = (c: ProposedChange) =>
    c.area !== null && forAll.some((all) => all.key === c.key && all.more_nets_percent === c.more_nets_percent);
  return changes.filter((c) => !isSaidAlready(c)).map((c) => changeLine(c, currency));
}

function changeLine(change: ProposedChange, currency: string | null): string {
  const percent = change.more_nets_percent;
  if (percent !== null) {
    const amount = `${Math.abs(percent)}% ${percent > 0 ? "more" : "fewer"} nets`;
    return `${amount} ${change.area === null ? "for the whole plan" : `in ${change.area}`}`;
  }
  const values = [change.before, change.value].map((v) => formatAmount(v, change.unit, currency)).join(" → ");
  return `${rateLabel(change.key)}${change.area === null ? "" : ` in ${change.area}`}: ${values}`;
}

/** The two totals people ask for first, and the rest. Without those two, everything is in the first part. */
export function splitTotals(totals: TotalChange[]): { main: TotalChange[]; rest: TotalChange[] } {
  const changed = totals.filter((t) => t.before !== t.after);
  const main = changed.filter((t) => ["total_cost", "nets"].includes(t.field));
  return main.length ? { main, rest: changed.filter((t) => !main.includes(t)) } : { main: changed, rest: [] };
}

/** What the server hears of the conversation so far. */
export function asTurns(exchanges: Exchange[], decisions: Decisions, currency: string | null): Turn[] {
  const stateOf = (id: string) =>
    decisions.made.includes(id) ? "made" : decisions.undone.includes(id) ? "undone" : "open";
  return exchanges
    .map(({ question, answer }, index) => ({
      question,
      answer: answer.text.slice(0, LONGEST_ANSWER),
      changes: answer.proposals.map((proposal, n) => ({
        what: proposalWords(proposal, currency).join("; ").slice(0, LONGEST_CHANGE),
        state: stateOf(offerId(index, n)) as Turn["changes"][number]["state"],
      })),
    }))
    .slice(-REMEMBERED);
}
