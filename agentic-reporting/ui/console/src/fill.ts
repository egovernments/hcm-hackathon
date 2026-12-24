/* What the chat may fill in beside the sections: who gets the report, when, for which days and as what. The page says what can be chosen;
   the chat answers with values from that; they go into the form like clicks. Nothing is saved or sent here. docs/CHAT-API.md */
import type { Setup, When } from "./net.ts";

export type Plan = { to: string[]; partner: boolean; yes: string[]; last: number; when: When; formats: string[] };
export type Filled = { when?: When; last?: number; to?: string[]; formats?: string[] };
export type Choices = { formats: string[]; when: When["type"][]; times: string[]; last: number[]; tomorrow: string };
const role = (k: string) => k.startsWith("role:");

/** Groups and "me" only. Of people chosen by name the chat learns how many there are, never who. */
export const forChat = (d: Setup, plan: Plan, c: Choices) => ({
  when: plan.when, ...(plan.last >= 0 && { last: plan.last }) /* the report's own dates: the chat has no word for them */, formats: plan.formats, others: plan.to.filter((k) => !role(k) && k !== d.me.id).length,
  to: plan.to.flatMap((k) => (k === d.me.id ? ["me"] : role(k) ? [k] : [])),
  choices: {
    to: [{ key: "me", label: "you" }, ...(d.can.others ? d.groups.filter((g) => role(g.key) && g.key !== "role:partner").map((g) => ({ key: g.key, label: g.label })) : [])],
    formats: c.formats, when: c.when, times: c.times, last: d.can.partnerOnly ? [0] : c.last, ...(d.lastDays[0] && { lastDay: d.lastDays[0] }), ...(d.sending?.once && { tomorrow: c.tomorrow }),
  },
});
/** The plan with what the chat filled in. People chosen by name stay. */
export const filledIn = (p: Plan, f: Filled, me: string): Plan => ({
  ...p, ...(f.when && { when: f.when }), ...(f.last !== undefined && { last: f.last }), ...(f.formats?.length && { formats: f.formats }),
  ...(f.to && { to: [...f.to.map((k) => (k === "me" ? me : k)), ...p.to.filter((k) => !role(k) && k !== me)] }),
});
/** What those fields were before, so that Undo takes back what the chat filled in and nothing clicked since. */
export const before = (p: Plan, f: Filled): Partial<Plan> => ({ ...(f.when && { when: p.when }), ...(f.last !== undefined && { last: p.last }), ...(f.formats?.length && { formats: p.formats }), ...(f.to && { to: p.to }) });
/** Which of the settings to show first: Recipient, Cadence or Channel. */
export const stepOf = (f: Filled) => (f.to ? 0 : f.when || f.last !== undefined ? 1 : 2);
