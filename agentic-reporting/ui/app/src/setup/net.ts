import { computed } from "@preact/signals";
import { askFirst } from "./ask.ts";
import { credentials, gate, inHouse, people, setAtWork, signedIn, whoIsSignedIn, without } from "../access.ts";
import { unsaved } from "../leaving.ts";
export { unsaved };
/** Changes on this page count as work: when the sign-in ends, the page is covered and stays, instead of going to the sign-in without them. */
setAtWork(() => unsaved.current);
import type { Section, Spec } from "../types";
import type { Mark } from "./words.tsx";
export type { Section, Spec };

export type When = { type: "daily" | "weekly" | "campaign_days" | "end_of_cycle" | "monthly" | "condition" | "once"; date?: string; time: string; weekday?: string; monthDay?: number | "last"; endsOn?: string; range?: { last: number } };
export type Send = { id: string; name: string; reportId: string; audience: string; campaign?: string; when: When; plain: string; active: boolean; channel?: string; finished?: boolean; status?: string | null; format?: string | null; formats?: string[]; to: string[]; toWords: string[]; next?: string | null; startNote?: string | null; last?: { at: string; test: boolean; status: string; why?: string | null } | null };
export type Me = { id: string; role: string; label: string; area?: { code: string; label: string } };
/** From the access policy, through the server. `why…` is a short reason to show beside something greyed out. */
export type Can = { may: boolean; others: boolean; partners: boolean; files: Record<string, boolean>; partnerOnly: boolean; superset?: boolean; newType: boolean; offer: boolean; whyOffer: string | null; why: string; whyOthers: string | null; whyPartners: string | null; limits: string[] };
export type Type = { id: string; title: string; answers: string; by: string | null; for: string[]; when: string; waiting: string[]; sends: Send[] };
/** A report somebody saved and nothing sends yet. */
export type Draft = { id: string; title: string; campaign: string; at: string };
export type Channel = { key: string; label: string; notice: string; connected: boolean; formats: string[] };
export type Setup = { type: { id: string; real: string; title: string; answers: string; waiting: string[]; own: boolean; version: number; offered: boolean; usual: number; cycle: boolean }; me: Me; can: Can; campaign: string; campaigns: { id: string; label: string }[]; timezone: string; lastDays: string[]; lastDay: string | null; rounds: { name: string; from: string; to: string }[]; yes: string[]; madeUpDays: { name: string; from: string; to: string }[];
  spec: Spec; changedTexts: Mark[]; editText: boolean; title: string; /** The place the whole report is about: "" is all areas, null when its parts differ. */ place?: string | null; saved: Saved | null; /** The same report in the reports app's editor. */ editor?: string | null; /** The days this report names itself, when they were chosen for it. */ ownDates?: Dates | null; /** Nobody got it and nothing sends it, so it can be deleted. */ draft?: boolean; sends: Send[]; partnerSends: Send[]; groups: { key: string; label: string; people: number | null; away: boolean }[]; names: { key: string; label: string; person?: boolean; away: boolean }[]; channels: Channel[]; sending: { together?: string[]; once?: boolean; drafts?: boolean } | null; asOf: string; testInbox: string | null; quiet?: boolean; closed?: boolean };
export type Saved = { id: string; version: number };

/** `soon`: nobody said no, something only can't be reached just now. */
export class Refused extends Error { constructor(m: string, public code: string, public saved?: Saved, public soon = false) { super(m); }
  /** Set by whoever really asks again by itself, so that the page says so only then. */ asksAgain = false; /** What the server answered with; 0 when it didn't. */ status = 0; /** Texts with a number somebody typed, which others are about to read. */ texts?: { at: string; text: string }[]; }
export async function api(path: string, body?: unknown, signal?: AbortSignal) {
  let r: Response;
  try { r = await fetch("/setup/api/" + path, { method: body === undefined ? "GET" : "POST", signal, headers: { ...credentials(), ...(signedIn.value && { "x-page-person": people.value[0]!.id }), ...(body !== undefined && { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new Refused("You seem to be offline. Try again when you are connected.", "OFFLINE", undefined, true); }
  if (r.ok) return r;
  const j = await r.json().catch(() => ({})); if (signedIn.value && (r.status === 401 || j.error?.code === "OTHER_PERSON")) void whoIsSignedIn(); const soon = [502, 503, 504].includes(r.status); const no = new Refused(j.error?.message ?? (soon ? "This can't be reached just now." : "That didn't work. Try again."), j.error?.code ?? "FAILED", j.saved, soon); no.status = r.status; if (Array.isArray(j.texts)) no.texts = j.texts; throw no;
}
export const get = async <T,>(path: string, signal?: AbortSignal) => (await api(path, undefined, signal)).json() as Promise<T>;
export const post = <T,>(path: string, body: unknown, signal?: AbortSignal) => askFirst(async (b) => (await api(path, b, signal)).json() as Promise<T>, body, (words) => confirm(words));

/** Opened on the public name: the test inbox has only a private address, so it is not linked there. */
export const outside = computed(() => !inHouse);
/** This address has no AI chat. */
export const noChat = computed(() => without.value.includes("chat"));
export const NOT_OUTSIDE = "not available from outside yet";
/** Asked just before a question goes to the chat: nothing typed by one person is sent as another. */
export const stillMe = async () => { if (!signedIn.value) return true; const was = people.value[0]?.id; await whoIsSignedIn(); return !gate.value && people.value[0]?.id === was; };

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
export const low = (s: string) => /^[A-Z][A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const often = (w: When) => ({ daily: "Every day", weekly: `Every ${cap(w.weekday ?? "week")}`, monthly: w.monthDay === "last" ? "The last day of every month" : `Day ${w.monthDay} of every month`, campaign_days: "Every campaign day", end_of_cycle: "At the end of each cycle", condition: "", once: w.date ? `Once, on ${longDay(w.date)}` : "Once, now" })[w.type] + (w.type === "once" && !w.date ? "" : ` at ${w.time}`);
/** The service's own sentence, without the parts the list doesn't need. */
export const howOften = (s: Send) => (s.when.type === "condition" ? s.plain.replace(/, \w+ time.*$/, "") : often(s.when));
