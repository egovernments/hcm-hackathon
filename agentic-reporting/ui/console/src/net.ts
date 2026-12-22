import { signal } from "@preact/signals";
import { credentials, people, switchTo, whoIsSignedIn } from "../../app/src/access.ts";
import type { Section, Spec } from "../../app/src/types";
export type { Section, Spec };

export type When = { type: "daily" | "weekly" | "campaign_days" | "end_of_cycle" | "monthly" | "condition"; time: string; weekday?: string; monthDay?: number | "last"; endsOn?: string; range?: { last: number } };
export type Send = { id: string; name: string; reportId: string; audience: string; campaign?: string; when: When; plain: string; active: boolean; format?: string | null; to: string[]; toWords: string[]; next?: string | null; startNote?: string | null; last?: { at: string; test: boolean; status: string } | null };
export type Me = { id: string; role: string; label: string; area?: { code: string; label: string } };
/** From the access policy, through the server. `why…` is a short reason to show beside something greyed out. */
export type Can = { may: boolean; others: boolean; partners: boolean; files: Record<string, boolean>; partnerOnly: boolean; newType: boolean; offer: boolean; whyOffer: string | null; why: string; whyOthers: string | null; whyPartners: string | null; limits: string[] };
export type Type = { id: string; title: string; answers: string; by: string | null; for: string[]; when: string; waiting: string[]; sends: Send[] };
export type Channel = { key: string; label: string; notice: string; connected: boolean; formats: string[] };
export type Setup = { type: { id: string; real: string; title: string; answers: string; waiting: string[]; own: boolean; version: number; offered: boolean; usual: number; cycle: boolean }; me: Me; can: Can; campaign: string; campaigns: { id: string; label: string }[]; timezone: string; lastDays: string[]; lastDay: string | null; rounds: { name: string; from: string; to: string }[]; yes: string[]; madeUpDays: { name: string; from: string; to: string }[];
  spec: Spec; title: string; saved: Saved | null; sends: Send[]; partnerSends: Send[]; groups: { key: string; label: string; people: number }[]; names: { key: string; label: string; person?: boolean }[]; channels: Channel[]; asOf: string; testInbox: string | null };
export type Saved = { id: string; version: number };

export class Refused extends Error { constructor(m: string, public code: string, public saved?: Saved) { super(m); } }
export async function api(path: string, body?: unknown, signal?: AbortSignal) {
  let r: Response;
  try { r = await fetch("/api/" + path, { method: body === undefined ? "GET" : "POST", signal, headers: { ...credentials(), ...(body !== undefined && { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new Refused("You seem to be offline. Try again when you are connected.", "OFFLINE"); }
  if (r.ok) return r;
  const j = await r.json().catch(() => ({})); throw new Refused(j.error?.message ?? "That didn't work. Try again.", j.error?.code ?? "FAILED", j.saved);
}
export const get = async <T,>(path: string, signal?: AbortSignal) => (await api(path, undefined, signal)).json() as Promise<T>;
export const post = async <T,>(path: string, body: unknown, signal?: AbortSignal) => (await api(path, body, signal)).json() as Promise<T>;

export const canSignIn = signal(false);
/** Opened on the public name: the sign-in and the test inbox have only private addresses, so they are not linked there. */
export const outside = signal(false);
/** Only Keycloak counts here: no menu of made-up people, and nothing to see before signing in. */
export const mustSignIn = signal(false);
export const NOT_OUTSIDE = "not available from outside yet";
export async function start() {
  if (!localStorage.getItem("console.seen")) { switchTo("state"); localStorage.setItem("console.seen", "1"); } // start with someone who sets up reports for others
  // Without saying who is asking: the answer is the same for everyone.
  try { const r = await fetch("/api/people"); if (!r.ok) throw 0; const p = (await r.json()) as { people: typeof people.value; canSignIn: boolean; mustSignIn?: boolean; outside?: boolean }; mustSignIn.value = !!p.mustSignIn; if (p.people.length) people.value = p.people; outside.value = !!p.outside; canSignIn.value = p.canSignIn; } catch { /* the menu keeps its own list */ }
  await whoIsSignedIn();
}

// ---- words
const D = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o });
export const longDay = (d: string) => D({ day: "numeric", month: "long", year: "numeric" }).format(new Date(d));
export const shortDay = (d: string) => D({ day: "numeric", month: "short" }).format(new Date(d));
/** Until the file is there with its own day and time: the last whole day before the data ends. */
export const upTo = (iso: string) => longDay(new Date(+new Date(iso) - 6e4).toISOString());
/** Typed titles partners would read, each with what they see without a yes. */
export type Titles = { question: string | null; titles: { title: string; instead: string }[]; notShown: { title: string; instead: string; why: string }[] };
export type Dates = { from: string; to: string };
/** "31 August 2026", "25 to 31 August 2026" or "2 July to 31 August 2026": the same words as in the file. */
export const datesText = ({ from, to }: Dates) => (from === to ? longDay(to) : `${D({ day: "numeric", ...(from.slice(0, 7) !== to.slice(0, 7) && { month: "long" }), ...(from.slice(0, 4) !== to.slice(0, 4) && { year: "numeric" }) }).format(new Date(from))} to ${longDay(to)}`);
/** The last n days up to the last one with data. 0 is the whole campaign, so no dates. */
export const lastly = (n: number, to: string | null): Dates | null => (n && to ? { from: new Date(+new Date(to) - (n - 1) * 864e5).toISOString().slice(0, 10), to } : null);
export const list = (l: string[]) => (l.length < 2 ? l[0] ?? "" : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
export const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const often = (w: When) => ({ daily: "Every day", weekly: `Every ${cap(w.weekday ?? "week")}`, monthly: w.monthDay === "last" ? "The last day of every month" : `Day ${w.monthDay} of every month`, campaign_days: "Every campaign day", end_of_cycle: "At the end of each cycle", condition: "" })[w.type] + ` at ${w.time}`;
/** The service's own sentence, without the parts the list doesn't need. */
export const howOften = (s: Send) => (s.when.type === "condition" ? s.plain.replace(/, \w+ time.*$/, "") : often(s.when));
