/* What a person has not finished yet: the draft, questions in Ask, which chat belongs to which report. Where it is kept:
   - "account": signed in. On our server (server/mine.mjs), for this person alone.
   - "browser": the menu of demo people, on an address that is v1's own. As before.
   - "page": nobody is signed in and the address is shared with another program. It ends with the page.
   Display choices (look, language, last campaign) are in kept.ts and always stay in the browser. */
import { effect, signal, type Signal } from "@preact/signals";
import { setAtWork, signedIn } from "./access.ts";
import { newDraftId, shelf, type Drafts, type Of } from "./report/shelf.ts";
import { trouble } from "./trouble.ts";
import type { Spec } from "./types";

type Where = "account" | "browser" | "page";
export const where = signal<Where>("browser");
const all = new Map<string, { s: Signal<any>; first: unknown; sent: string }>();
const nameOf = (k: string) => (k.startsWith("ss.") ? k : "cr." + k);
const local = (k: string) => { try { const v = localStorage.getItem(nameOf(k)); return v ? JSON.parse(v) : null; } catch { return null; } };
/** The unfinished reports. Each is written by itself, as "drafts/<id>". */
export const drafts = shelf((id) => { if (where.peek() === "browser") inBrowser(id); else if (where.peek() === "account") soon("drafts/" + id); });
/** Two versions of one report met: this page goes on with its own, beside the other one. */
export const met = signal<{ from: string; to: string | null } | null>(null);
const draftIn = (k: string) => /^drafts\/(.+)$/.exec(k)?.[1];
let whose = "", ready = false, given: Record<string, any> = {};

/** A value to use like any signal. It is filled by startMine(), before the first screen. */
export function mine<T>(k: string, first: T): Signal<T> {
  const s = signal<T>((where.peek() === "browser" ? local(k) : given[k]) ?? first), it = { s, first, sent: ready ? JSON.stringify(s.peek()) : "" }; all.set(k, it);
  effect(() => { const text = JSON.stringify(s.value); if (!ready || text === it.sent) return; it.sent = text; if (where.peek() === "browser") { try { localStorage.setItem(nameOf(k), text); } catch { /* private mode: it lasts as long as the page */ } } else if (where.peek() === "account") soon(k); });
  return s;
}

/* ---------- writing to the account: the newest value of each key, one request at a time, and again until it works ---------- */
const due = new Map<string, number>(), waiting = new Set<{ k: string; ok: () => void; no: (e: Error) => void }>();
let going = false, now = "", timer = 0, tries = 0;
/** Shared with another program: then old work can not be left in the browser. */
export const shared = signal(false);
export const unsaved = () => due.size > 0 || going;
function soon(k: string, ms = 500) { due.set(k, Date.now()); clearTimeout(timer); timer = window.setTimeout(run, ms); }
class Lost extends Error { code: string; constructor(code: string) { super("Your draft could not be saved. Check the connection, then try again."); this.code = code; } }
async function put(k: string, last = false, value?: unknown) {
  const one = draftIn(k), body = JSON.stringify(one ? drafts.body(one, last && now === k) : { value: value === undefined ? all.get(k)!.s.peek() : value }); let r: Response;
  try { r = await fetch("/mine/" + k, { method: "PUT", headers: { "content-type": "application/json", "x-mine-for": whose }, body, redirect: "manual", signal: AbortSignal.timeout(20_000), keepalive: last && body.length < 60_000 }); } catch { throw new Lost("lost"); }
  if (r.ok) { if (one && !last) drafts.kept(one, (await r.json()).rev); return; }
  if (one && r.status === 409 && (await r.clone().json().catch(() => ({}))).code === "CHANGED") { if (!last) await clash(one); return; }
  if (r.type === "opaqueredirect" || r.status === 401) throw new Lost("signin"); throw new Lost(r.status === 409 ? "other" : r.status === 413 ? "big" : "lost");
}
async function run() {
  if (going) return; going = true; clearTimeout(timer);
  try {
    while (due.size) { const k = due.keys().next().value!; due.delete(k); now = k; try { await put(k); } catch (e) { due.set(k, 0); throw e; } finally { now = ""; } for (const w of [...waiting]) if (w.k === k && !due.has(k)) { waiting.delete(w); w.ok(); } }
    tries = 0; if (["lost", "big", "signin"].includes(trouble.peek())) trouble.value = "";
  } catch (e) {
    const code = (e as Lost).code; trouble.value = code as any; for (const w of waiting) w.no(e as Error); waiting.clear();
    // "big" and "other" don't get better by trying again: the next change, or a reload, does that.
    if (code === "lost" || code === "signin") timer = window.setTimeout(run, Math.min(30_000, 2000 * 2 ** tries++));
  } finally { going = false; }
}
/** Reads the unfinished reports again: another tab or device may have changed some. What this page still has to write stays. Says nothing when it can't: the ones it has are still shown. */
export async function lookAgain() {
  if (where.peek() === "browser") return drafts.fill(browserDrafts()); if (where.peek() !== "account") return;
  try { const r = await fetch("/mine/", { redirect: "manual", signal: AbortSignal.timeout(8000) }), d = r.ok ? await r.json() : null; if (d?.person === whose) drafts.fill(d.values.drafts, (id) => due.has("drafts/" + id) || now === "drafts/" + id); } catch { /* another time */ }
}
async function clash(id: string) { const to = drafts.beside(id); await lookAgain(); met.value = { from: id, to }; }
/* In the browser the same rule holds between two tabs: whoever writes must know the newest one. */
const browserDrafts = (): Drafts => local("drafts") ?? {};
function inBrowser(id: string) {
  const have = browserDrafts(), b = drafts.body(id); if ((have[id]?.rev ?? 0) !== b.rev) { const to = drafts.beside(id); drafts.fill(browserDrafts(), (x) => x === to); met.value = { from: id, to }; return; }
  const { [id]: _, ...rest } = have, rev = b.value ? b.rev + 1 : 0; try { localStorage.setItem(nameOf("drafts"), JSON.stringify(b.value ? { ...rest, [id]: { ...b.value, at: new Date().toISOString(), rev } } : rest)); drafts.kept(id, rev); } catch { /* private mode: it lasts as long as the page */ }
}
/** Before there was room for one only. It is copied into the list once, and stays where it was: the app before this one still reads it. */
function moveOne() { const d = local("draft"), text = JSON.stringify(d); if (!d?.sections?.length || localStorage.getItem("cr.draft.copied") === text) return; const id = drafts.list().find((x) => JSON.stringify(x.spec) === JSON.stringify(d))?.id ?? newDraftId(); drafts.write(id, d, null); if (browserDrafts()[id]) try { localStorage.setItem("cr.draft.copied", text); } catch { /* it is copied again next time */ } }
/** Keeps one report and waits until it is really kept, for a page about to be left. */
export async function saveDraft(id: string, spec: Spec, saved: Of | null = null) {
  if (where.peek() === "page") throw new Error(signedIn.peek() ? UNREAD : "Sign in first. Without that, a draft can't leave this page.");
  drafts.write(id, spec, saved); if (where.peek() === "browser") { if (!browserDrafts()[drafts.at(id)]) throw new Error("This browser can't keep the draft. Save the report first."); return drafts.at(id); }
  // Again when it got an id of its own on the way.
  for (let k; due.has(k = "drafts/" + drafts.at(id)) || now === k;) { soon(k, 0); await new Promise<void>((ok, no) => waiting.add({ k: k!, ok, no })); } return drafts.at(id);
}
const UNREAD = "Your drafts could not be read just now. Nothing was changed. Try again in a moment.";
/** Sets a value and waits until it is really kept. Throws when it isn't, so the page doesn't change before that.
    What the person typed stays and is tried again by itself. With `once` a failure leaves everything as it was, now and later: for anything that takes the place of something else. */
export async function saveMine<T>(s: Signal<T>, v: T, once = false) {
  const [k, x] = [...all].find(([, x]) => x.s === s)!;
  if (where.peek() === "page") throw new Error(signedIn.peek() ? UNREAD : "Sign in first. Without that, a draft can't leave this page.");
  if (where.peek() === "browser") { localStorage.setItem(nameOf(k), JSON.stringify(v)); s.value = v; return; }
  if (once) { while (going) await new Promise((r) => setTimeout(r, 50)); await put(k, false, v); due.delete(k); x.sent = JSON.stringify(v); s.value = v; return; }
  s.value = v; soon(k, 0); await new Promise<void>((ok, no) => waiting.add({ k, ok, no }));
}
/** Waits until everything typed is kept. False when that doesn't work just now, or when nothing is kept beyond this page. */
export async function settled() { if (where.peek() === "page") return !drafts.list().length; for (let i = 0; i < 60 && unsaved() && !trouble.peek(); i++) { if (due.size && !going) run(); await new Promise((r) => setTimeout(r, 100)); } return !unsaved(); }
/** The value as it is kept now, also when another tab or device changed it. Throws when that can't be known. */
export async function freshMine<T>(s: Signal<T>): Promise<T> {
  const [k, x] = [...all].find(([, x]) => x.s === s)!; if (where.peek() === "page" && signedIn.peek()) throw new Error(UNREAD); if (where.peek() === "page" || due.has(k)) return s.peek(); if (where.peek() === "browser") return local(k) ?? (x.first as T);
  let d: any = null; try { const r = await fetch("/mine/", { redirect: "manual", signal: AbortSignal.timeout(8000) }); if (r.ok) d = await r.json(); } catch { /* said below */ } if (!d || d.person !== whose) throw new Error(UNREAD); return d.values[k] ?? x.first;
}

/** Called once, after whoIsSignedIn() and before the first screen. The chat on a reading page asks only once and briefly: it can do without. */
export async function startMine(tries = 2, ms = 4000) {
  if (ready) return;
  // Our own machine names never share their address, so demo people there need not wait for an answer.
  if (signedIn.value || location.protocol === "https:") {
    let d: any = null; for (let i = 0; i < tries && !d; i++) { try { const r = await fetch("/mine/", { redirect: "manual", signal: AbortSignal.timeout(ms) }); if (r.ok) d = await r.json(); } catch { /* once more */ } if (!d && i < tries - 1) await new Promise((k) => setTimeout(k, 400)); }
    if (d?.person) { whose = d.person; where.value = "account"; } else if (!d || d.shared || signedIn.value) where.value = "page";
    if (!d && signedIn.value) trouble.value = "unread";
    given = d?.values ?? {}; shared.value = !!d?.shared;
    if (where.value !== "browser") for (const [k, x] of all) { x.s.value = given[k] ?? x.first; x.sent = JSON.stringify(x.s.value); }
    if (where.value === "account") { drafts.fill(given.drafts); look(); }
  }
  if (where.peek() === "browser") { drafts.fill(browserDrafts()); moveOne(); }
  drafts.aim.value = drafts.list()[0]?.id ?? "";
  ready = true; setAtWork(unsaved);
  addEventListener("pagehide", () => { for (const k of due.keys()) put(k, true).catch(() => {}); });
  addEventListener("beforeunload", (e) => { if (where.peek() === "account" && unsaved() && trouble.peek()) e.preventDefault(); });
}

/* ---------- work from before signing in, still in this browser. It may be someone else's, so a person decides ---------- */
export type Old = { drafts: Spec[]; saved: any[]; turns: any[] };
export const old = signal<Old | null>(null);
const OLD = ["draft", "drafts", "saved", "turns", "chat.talks", "chat.draft", "ss.waiting"];
function look() { const l = (k: string) => { const v = local(k); return Array.isArray(v) ? v : []; }, o: Old = { drafts: [local("draft"), ...Object.values(browserDrafts()).map((x) => x.spec)].filter((d) => d?.sections?.length), saved: l("saved"), turns: l("turns").length > 1 ? l("turns") : [] /* Ask puts the first one there itself */ }; if (o.drafts.length || o.saved.length || o.turns.length) old.value = o; else if (shared.peek()) forget(); }
function forget() { for (const k of OLD) try { localStorage.removeItem(nameOf(k)); } catch { /* none there */ } old.value = null; }
export const dropOld = forget;
/** Into this person's account, beside what is there already. The browser's copy goes only when the server has it. Chats stay behind: they belong to whoever asked. */
export async function keepOld() {
  const o = old.value; if (!o) return; const g = (k: string) => (all.get(k) ?? (mine(k, []), all.get(k)!)).s;
  const have = new Set(g("saved").peek().map((x: any) => x.id));
  // Each piece leaves the browser as soon as the server has it, so a second try after a failure stores nothing twice.
  const done = (p: Partial<Old>, ...keys: string[]) => { for (const k of keys) localStorage.removeItem(nameOf(k)); old.value = { ...old.value!, ...p }; };
  // One already there, from a first try that failed later on, is not added again.
  for (const d of o.drafts) { const t = JSON.stringify(d); if (!drafts.list().some((x) => JSON.stringify(x.spec) === t)) await saveDraft(newDraftId(), d); }
  if (o.drafts.length) done({ drafts: [] }, "draft", "drafts");
  if (o.saved.length) { await saveMine(g("saved"), [...o.saved.filter((x) => !have.has(x.id)), ...g("saved").peek()], true); done({ saved: [] }, "saved"); }
  if (o.turns.length) { const ids = new Set(g("turns").peek().map((x: any) => x.id)); await saveMine(g("turns"), [...o.turns.filter((x) => !ids.has(x.id)), ...g("turns").peek()].slice(-12), true); }
  forget();
}
