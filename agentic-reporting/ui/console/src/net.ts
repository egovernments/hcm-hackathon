import { askFirst } from "./ask.ts";
import { signal } from "@preact/signals";
import { credentials, people, signedIn, switchTo } from "../../app/src/access.ts";
import type { Section, Spec } from "../../app/src/types";
import type { Mark } from "./words.tsx";
export type { Section, Spec };

export type When = { type: "daily" | "weekly" | "campaign_days" | "end_of_cycle" | "monthly" | "condition" | "once"; date?: string; time: string; weekday?: string; monthDay?: number | "last"; endsOn?: string; range?: { last: number } };
export type Send = { id: string; name: string; reportId: string; audience: string; campaign?: string; when: When; plain: string; active: boolean; channel?: string; finished?: boolean; status?: string | null; format?: string | null; formats?: string[]; to: string[]; toWords: string[]; next?: string | null; startNote?: string | null; last?: { at: string; test: boolean; status: string; why?: string | null } | null };
export type Me = { id: string; role: string; label: string; area?: { code: string; label: string } };
/** From the access policy, through the server. `why…` is a short reason to show beside something greyed out. */
export type Can = { may: boolean; others: boolean; partners: boolean; files: Record<string, boolean>; partnerOnly: boolean; newType: boolean; offer: boolean; whyOffer: string | null; why: string; whyOthers: string | null; whyPartners: string | null; limits: string[] };
export type Type = { id: string; title: string; answers: string; by: string | null; for: string[]; when: string; waiting: string[]; sends: Send[] };
export type Channel = { key: string; label: string; notice: string; connected: boolean; formats: string[] };
export type Setup = { type: { id: string; real: string; title: string; answers: string; waiting: string[]; own: boolean; version: number; offered: boolean; usual: number; cycle: boolean }; me: Me; can: Can; campaign: string; campaigns: { id: string; label: string }[]; timezone: string; lastDays: string[]; lastDay: string | null; rounds: { name: string; from: string; to: string }[]; yes: string[]; madeUpDays: { name: string; from: string; to: string }[];
  spec: Spec; changedTexts: Mark[]; editText: boolean; title: string; /** The place the whole report is about: "" is all areas, null when its parts differ. */ place?: string | null; saved: Saved | null; /** The same report in the reports app's editor. */ editor?: string | null; /** The days this report names itself, when they were chosen for it. */ ownDates?: Dates | null; /** Nobody got it and nothing sends it, so it can be deleted. */ draft?: boolean; sends: Send[]; partnerSends: Send[]; groups: { key: string; label: string; people: number | null; away: boolean }[]; names: { key: string; label: string; person?: boolean; away: boolean }[]; channels: Channel[]; sending: { together?: string[]; once?: boolean; drafts?: boolean } | null; asOf: string; testInbox: string | null; quiet?: boolean; closed?: boolean };
export type Saved = { id: string; version: number };

/** `soon`: nobody said no, something only can't be reached just now. */
export class Refused extends Error { constructor(m: string, public code: string, public saved?: Saved, public soon = false) { super(m); }
  /** Set by whoever really asks again by itself, so that the page says so only then. */ asksAgain = false; /** Texts with a number somebody typed, which others are about to read. */ texts?: { at: string; text: string }[]; }
export async function api(path: string, body?: unknown, signal?: AbortSignal) {
  let r: Response;
  try { r = await fetch("/api/" + path, { method: body === undefined ? "GET" : "POST", signal, headers: { ...credentials(), ...(signedIn.value && { "x-page-person": people.value[0]!.id }), ...(body !== undefined && { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new Refused("You seem to be offline. Try again when you are connected.", "OFFLINE", undefined, true); }
  if (r.ok) return r;
  const j = await r.json().catch(() => ({})); if (AWAY.includes(j.error?.code)) away.value = true; if (signedIn.value && (r.status === 401 || j.error?.code === "OTHER_PERSON")) void whoNow(); const soon = [502, 503, 504].includes(r.status); const no = new Refused(j.error?.message ?? (soon ? "This can't be reached just now." : "That didn't work. Try again."), j.error?.code ?? "FAILED", j.saved, soon); if (Array.isArray(j.texts)) no.texts = j.texts; throw no;
}
export const get = async <T,>(path: string, signal?: AbortSignal) => (await api(path, undefined, signal)).json() as Promise<T>;
export const post = <T,>(path: string, body: unknown, signal?: AbortSignal) => askFirst(async (b) => (await api(path, b, signal)).json() as Promise<T>, body, (words) => confirm(words));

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
  await whoNow(); if (signedIn.value) { setInterval(() => { if (!document.hidden) void whoNow(); }, 60_000); /* a tab out of sight must not keep a sign-in going */ document.addEventListener("visibilitychange", () => { if (!document.hidden) void whoNow(); }); }
}
/** Set by a page with changes that aren't saved. */
export const unsaved = { current: false };
/** The sign-in is over, but something typed is still on the page: it stays, the figures are hidden, and signing in in another tab brings everything back. */
export const ended = signal(false);
const typed = () => unsaved.current || [...document.querySelectorAll<HTMLInputElement>("main textarea, main form input:not([type=checkbox]):not([type=radio])")].some((x) => x.value.trim());
/** Keycloak can't say whether the sign-in still stands: the figures are hidden and typed words stay, until it answers again. */
export const away = signal(false);
const AWAY = ["KEYCLOAK_UNAVAILABLE", "KEYS_UNAVAILABLE"];
/** Who is signed in now? Asked before the first screen, every minute, on coming back to the tab, and when a request is refused. */
let left = false;
export async function whoNow() {
  let r: Response; try { r = await fetch("/auth/me"); } catch { return; }
  if (r.status === 503) { away.value = true; return; }
  if (!r.ok && r.status !== 401) return;
  away.value = false;
  const p = r.ok ? (await r.json()).person : null;
  if (!p) { if (!signedIn.value || ended.value) return; if (typed()) ended.value = true; else location.href = "/auth/login?" + new URLSearchParams({ next: location.pathname + location.search + location.hash }); return; }
  const id = `${p.tenant}:${p.sub}`, code = p.areas.length === 1 && p.areas[0] !== "*" ? p.areas[0].replaceAll("/", "|") : null, role = p.roles[0] ?? "", was = people.value[0];
  // Somebody else, or other rights: nothing of the old screen may stay.
  if (signedIn.value && was && (was.id !== id || was.role !== role || was.code !== code)) { unsaved.current = false; left = true; return location.reload(); }
  ended.value = false; if (signedIn.value) return;
  signedIn.value = { name: p.name || p.username, username: p.username }; people.value = [{ id, role, code, label: p.name || p.username }];
}
/** Asked just before a question goes to the chat: nothing typed by one person is sent as another. */
export const stillMe = async () => { if (!signedIn.value) return true; await whoNow(); return !ended.value && !left && !away.value; };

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
