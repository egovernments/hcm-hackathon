/* The conversation: what was asked, what has arrived, and what the person did with it. Kept only for this tab and this person. */
import { at } from "../base.ts";
import { effect, signal } from "@preact/signals";
import { person, sure } from "../access.ts";
import { mine, saveDraft } from "../mine.ts";
import { newDraftId } from "../report/shelf.ts";
import * as g from "../guide/store.ts";
import { openPlace, openReport, type OpenReport } from "../openReport";
import { between, run as apply } from "../ops.ts";
import { newSpec } from "../store";
import type { Section, Spec } from "../types";
import * as api from "./api.ts";
import { ChatError, type Confirm, type Context, type Event, type Proposal, type Status } from "./api.ts";
import { STR } from "./strings.ts";

export const t = () => STR[g.lang.value] ?? STR.en;
export const isOpen = signal(false);
export const status = signal<Status | null>(null);
/** How one turn stands. `slow`: 1 a little, 2 a lot. */
export type Live = { key: string; message: string; events: Event[]; state: "busy" | "done" | "stopped" | "failed"; slow: 0 | 1 | 2; problem?: { text: string; retry: boolean } };
export const turns = signal<Live[]>([]);
/** The assistant no longer has the conversation this page was in: it was restarted, or two hours went by. */
export const forgotten = signal(false);
/** What became of a proposal or an action, by its id. */
export type Fate = { state: "busy" | "accepted" | "opened" | "dismissed" | "ran" | "cancelled" | "failed"; text?: string; retry?: boolean; /** The same suggestion can simply be taken again; nothing has to be asked anew. */ same?: boolean; before?: string; after?: string; report?: string; test?: boolean; more?: Proposal };
export const fates = signal<Record<string, Fate>>({});
/** The proposal being looked at on the page. */
export const onPage = signal<string | null>(null);
/** On a phone, the sheet steps aside so the page can be seen. */
export const aside = signal(false);

export const width = signal(innerWidth); addEventListener("resize", () => { width.value = innerWidth; });
export const isPhone = () => width.value <= 760;
/** Below this the panel lies over the page, so it steps aside when the page has to be seen. */
export const covers = () => width.value < 1240;

/** Set on a reading page (src/read/ask.tsx), where the report is read and not edited. `changed` is said beside every answer. */
export type Asked = { ask?: string; key: string; savedId: string | null; spec: Spec; canEdit: boolean; label: string; questions: string[]; edit: string; note?: string; changed?: string };
export const reading = signal<Asked | null>(null);
/** One conversation for each report, by person and report. `draft` tells an unsaved report from the next one, also after a reload: its parts keep their ids. */
const talks = mine<Record<string, string>>("chat.talks", {}), draft = mine<{ key: string; ids: string[] } | null>("chat.draft", null);
let doc = "none", carry = 0;
let run: AbortController | null = null, asked = 0;
const setTurn = (key: string, p: Partial<Live> | ((x: Live) => Partial<Live>)) => { turns.value = turns.value.map((x) => x.key === key ? { ...x, ...(typeof p === "function" ? p(x) : p) } : x); };
export const setFate = (id: string, f: Fate) => { fates.value = { ...fates.value, [id]: f }; };
const saveTalk = (id: string | null) => { const k = `${person.value.id}|${doc}`, { [k]: _, ...rest } = talks.value; talks.value = Object.fromEntries(Object.entries(id ? { ...rest, [k]: id } : rest).slice(-30)); };
const talk = () => talks.value[`${person.value.id}|${doc}`];
export const busy = () => turns.value.at(-1)?.state === "busy";

export async function loadStatus() { const who = person.value.id; let s: Status; try { s = await api.getStatus(); } catch (e) { s = { on: false, code: (e as ChatError).code || "DOWN", message: (e as ChatError).message || undefined }; } if (who === person.value.id) status.value = s; }
/** Shows the conversation again after a reload. The assistant keeps it for two hours. */
async function restore() {
  const id = talk(), who = person.value.id, at = doc; if (!id || turns.value.length) return;
  try { const d = await api.getTalk(id); if (who !== person.value.id || at !== doc || turns.value.length) return; turns.value = d.turns.map((x) => ({ key: x.turn, message: x.message, events: x.events, slow: 0, state: x.events.some((e) => e.type === "done" && e.why === "stopped") ? "stopped" : "done" })); }
  catch (e) { if ((e as ChatError).code === "GONE" && who === person.value.id && at === doc && talk() === id) { saveTalk(null); forgotten.value = true; } }
}
function clear() { forgotten.value = false; asked++; run?.abort(); run = null; turns.value = []; fates.value = {}; onPage.value = null; aside.value = false; }
// Another person never sees the last one's conversation.
let who = ""; effect(() => { const id = person.value.id; if (!sure.value || id === who) return; const first = !who; who = id; queueMicrotask(() => { if (!first) clear(); status.value = null; loadStatus().then(() => { if (status.value?.on) restore(); }); }); });
/** Another report has its own conversation; going back to one within two hours goes on with it. Closing a report changes nothing, and a report made here takes this conversation along. */
effect(() => {
  const r = openReport.value; if (!r) return; const page = reading.peek(); if (page) { const next = page.savedId ? "r:" + page.savedId : "p:" + page.key; if (next !== doc) { clear(); doc = next; if (status.peek()?.on) restore(); } return; }
  const ids = r.spec.sections.map((s) => s.id);
  queueMicrotask(() => {
    if (openReport.value !== r) return; const d = draft.peek(), same = !!d && (d.ids.some((x) => ids.includes(x)) || (!ids.length && !d.ids.length) || (doc === d.key && (!ids.length || !d.ids.length)));
    const next = r.savedId ? "r:" + r.savedId : same ? d!.key : "d:" + g.uid();
    if (!r.savedId && (next !== d?.key || d.ids.join() !== ids.join())) draft.value = { key: next, ids }; else if (r.savedId && same) draft.value = null;
    if (next === doc) return; const id = talk(), along = Date.now() < carry || (!!r.savedId && same && doc === d!.key); carry = 0;
    if (along) { if (id) saveTalk(null); doc = next; if (id) saveTalk(id); return; } // the same report, now saved, or one made from this conversation
    clear(); doc = next; if (status.value?.on) restore();
  });
});
export function fresh() { const id = talk(); clear(); saveTalk(null); if (id) api.forget(id); }

const SCREEN: Record<string, Context["screen"]> = { home: "home", ask: "catalogue", data: "catalogue", dashboards: "reports", reports: "reports", edit: "report" };
export const selected = (): Section | null => { const r = openReport.value; return r?.view.sections.find((s) => s.id === r.selected) ?? null; };
/** Only whose turn it is to know: the page, the report as it is now, the selected part, the campaign and the language. Never the role. */
function context(): Context {
  const r = openReport.value, p = openPlace.value, id = r?.savedId ?? undefined;
  return { screen: r?.setup ? "report" : SCREEN[p.at] ?? "home", ...(r?.setup && !r.setup.checking ? { setup: r.setup.offers() } : {}), ...(r ? { report: { ...(id ? { id } : {}), spec: r.spec }, ...(r.selected ? { part: r.selected } : {}) } : {}), ...(r?.spec.campaign || p.campaign ? { campaign: r?.spec.campaign || p.campaign } : {}), language: g.lang.value, surface: reading.value ? "reader" : "editor", ...(reading.value ? { can_edit: reading.value.canEdit } : {}) };
}

export async function ask(message: string, replace?: string) {
  message = message.trim(); if (!message || message.length > 2000 || busy()) return;
  forgotten.value = false; const mine = ++asked, key = g.uid(), before = turns.value.filter((x) => x.key !== replace), c = run = new AbortController();
  turns.value = [...before, { key, message, events: [], state: "busy", slow: 0 }];
  // Silence for 8 seconds is worth a word, 40 seconds a warning, 3 minutes a broken connection.
  let last = Date.now(), quiet = false; const watch = setInterval(() => { const s = (Date.now() - last) / 1000, slow = s > 40 ? 2 : s > 8 ? 1 : 0; if (s > 180) { quiet = true; c.abort(); } setTurn(key, (x) => x.slow === slow ? {} : { slow }); }, 1000);
  const go = () => api.ask({ ...(talk() ? { conversation: talk() } : {}), message, context: context() }, c.signal, (e) => {
    if (mine !== asked) return; last = Date.now(); if (e.type === "start") { if (e.fresh) turns.value = turns.value.filter((x) => x.key === key); saveTalk(e.conversation); }
    setTurn(key, (x) => ({ slow: 0, events: [...x.events, e] })); if (e.type === "proposal" && e.kind === "change" && openReport.value) onPage.value = e.id;
  });
  const fail = (text: string, retry: boolean) => setTurn(key, { state: "failed", problem: { text, retry } });
  try {
    try { await go(); } catch (e) {
      if (!(e instanceof ChatError && e.code === "GONE" && talk())) throw e; if (mine !== asked) return; saveTalk(null);
      // "And there?" means nothing without what was said before: it goes back into the box, and the person asks in full. A first question stands by itself.
      if (before.length) { turns.value = before; forgotten.value = true; draftText.value = message; return; } await go();
    }
    if (mine === asked) setTurn(key, (x) => ({ state: x.events.some((e) => e.type === "done" && e.why === "stopped") ? "stopped" : "done" }));
  } catch (e) {
    if (mine !== asked) return;
    if (!(e instanceof ChatError)) return quiet ? fail(t().cut, true) : setTurn(key, { state: "stopped" });
    if (e.code === "NO_KEY") { loadStatus(); turns.value = turns.value.filter((x) => x.key !== key); return; }
    fail(e.code === "OFFLINE" ? t().offline : e.code === "CUT" ? t().cut : e.message || t().failed, e.retry || e.code === "BUSY");
  } finally { clearInterval(watch); if (run === c) run = null; }
}
/** Whether this person can ask now. Reads a signal, so a part of the page that calls it while drawing follows it by itself. */
export const canAsk = () => !!status.value?.on;
/** Words put into the panel's box from elsewhere, for the person to send. */
export const draftText = signal("");
/** A question typed somewhere else on the page: opens the panel and asks it in the open conversation. What can't be sent now waits in the box. */
export async function askChat(text: string) {
  text = text.trim(); if (!text) return; isOpen.value = true; aside.value = false;
  if (!status.value?.on) await loadStatus(); if (!status.value?.on || busy() || text.length > 2000) { draftText.value = text; return; }
  await ask(text);
}
export function stop() { const id = talk(); if (!run) return; run.abort(); if (id) api.stopTalk(id); }

/* ---------- what the person decides ---------- */
const json = (s: Spec) => JSON.stringify([s.title, s.subtitle, s.filters, s.audience, s.sections]);
/** The report and, where they are set too, its recipients and times: what Undo would bring back. */
const mark = (r: OpenReport) => json(r.spec) + (r.setup ? JSON.stringify(r.setup.offers()) : "");
const why = (e: unknown) => (e as ChatError).message || ((e as ChatError).code === "OFFLINE" ? t().offline : t().failed);
/** Undone is read off the page, so the editor's own Undo button counts too. */
export const isUndone = (f: Fate | undefined) => !!f?.before && f.before !== f.after && !!openReport.value && mark(openReport.value) === f.before;
export const canUndo = (f: Fate | undefined) => !!f?.after && !!openReport.value && mark(openReport.value) === f.after;

/** The page takes in the report and the settings one after the other. Undo starts from how they are once both stand still, at most two seconds later. */
async function drawn(was: string) { let last = was, still = 0; for (let i = 0; i < 20 && still < 2; i++) { await new Promise((k) => setTimeout(k, 100)); const r = openReport.value, now = r ? mark(r) : ""; still = now !== was && now === last ? still + 1 : 0; last = now; } }
export async function accept(p: Proposal) {
  const onSheet = aside.value, r = openReport.value; if (p.kind === "change" && !r) return setFate(p.id, { state: "failed", text: t().noReport, retry: false });
  setFate(p.id, { state: "busy" });
  try {
    const copy = p.kind === "change" && p.apply === "copy", sent = r?.spec, was = r ? mark(r) : "", d = await api.accept(p.id, p.kind === "change" ? sent : undefined, copy), now = openReport.value;
    if (p.kind === "new" || copy) { startReport(d.spec); setFate(p.id, { state: "opened" }); if (covers()) isOpen.value = false; return; }
    if (!now || !sent || json(now.spec) !== json(sent)) return setFate(p.id, { state: "failed", text: t().failed, retry: true });
    // The same named changes as by hand, one step for Undo together. If they don't lead there exactly, the whole report is taken; the mark tells tests which.
    const next = now.setup && !p.changes.some((c) => c.op === "title") ? { ...d.spec, title: sent.title } : d.spec, want = now.take(next, p.changes), ops = between(now.spec, want), made = ops ? ops.reduce(apply, now.spec) : want; performance.mark(ops ? "ai-change-by-name" : "ai-change-whole");
    if (now.setup) { now.setup.fill(made, d.setup); await drawn(was); } else now.change(() => made);
    onPage.value = null; setFate(p.id, { state: "accepted", before: was, after: now.setup && openReport.value ? mark(openReport.value) : json(made) });
    const first = p.changes.find((c) => c.op !== "remove" && d.spec.sections.some((s) => s.id === c.part)); if (first) requestAnimationFrame(() => document.querySelector(`[data-sec="${CSS.escape(first.part!)}"]`)?.scrollIntoView({ block: "center" }));
    if (covers() && onSheet) g.toast(t().accepted, { label: t().undo, run: () => openReport.value?.undo() }); // with the chat in front, its card says so and has Undo
  } catch (e) { onPage.value = null; setFate(p.id, { state: "failed", text: why(e), retry: true }); }
}
/** From a reading page into the editor. The conversation is kept with the report, so the editor's own panel shows the suggestion again. */
export function toEditor() { try { sessionStorage.setItem("cr.chat.open", "1"); } catch { /* the panel then opens with one more tap */ } location.href = at(reading.value!.edit); }
/** A report of the person's own, opened in the editor as a draft. */
async function toDraft(spec: Spec) { location.href = at("/#/edit/") + await saveDraft(newDraftId(), { ...spec, id: "" }); }
/** What the assistant already gave for a suggestion, so that trying again after a failed save doesn't accept it twice. */
const given = new Map<string, Spec>();
export async function takeCopy(p: Proposal) {
  const was = fates.peek()[p.id]; if (was?.state === "busy") return; setFate(p.id, { state: "busy" });
  let refused = false; // the assistant said no: then only asking anew helps
  try { refused = !given.has(p.id); const spec = given.get(p.id) ?? (await api.accept(p.id, p.kind === "change" ? reading.value!.spec : undefined, p.kind === "change")).spec; given.set(p.id, spec); refused = false; await toDraft(spec); given.delete(p.id); setFate(p.id, { state: "opened" }); } catch (e) { setFate(p.id, { state: "failed", text: why(e), retry: true, same: !refused }); }
}
/** Opens the panel on a report, with a question already asked if one was tapped. */
export async function openChat(a: Asked) {
  const { ask: q, ...page } = a, nothing = () => {}; reading.value = page as Asked;
  openReport.value = { spec: a.spec, view: a.spec, savedId: a.savedId, selected: null, select: nothing, change: nothing, add: () => [], take: (to) => to, undo: nothing }; isOpen.value = true; if (!q) return;
  await new Promise((k) => setTimeout(k)); if (!status.value?.on) await loadStatus(); if (!status.value?.on) return;
  if (busy()) stop(); clear(); saveTalk(null); await ask(q);
}
export function dismiss(p: Proposal) { setFate(p.id, { state: "dismissed" }); if (onPage.value === p.id) onPage.value = null; api.dismiss(p.id); }
export async function confirm(x: Confirm) {
  if (fates.value[x.id]?.state === "busy") return; setFate(x.id, { state: "busy" });
  try {
    const d = await api.confirm(x.id);
    if (d.file) { const a = document.createElement("a"), u = URL.createObjectURL(d.file.blob); a.href = u; a.download = d.file.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); }
    setFate(x.id, { state: "ran", text: d.file ? t().downloaded.replace("{x}", d.file.name) : [d.text, d.schedule?.plain].filter(Boolean).join(" ") || t().ran, report: d.report?.id, test: d.simulated, more: d.proposal });
  } catch (e) { setFate(x.id, { state: "failed", text: why(e), retry: (e as ChatError).code !== "GONE" }); }
}
export function cancel(x: Confirm) { setFate(x.id, { state: "cancelled" }); api.cancel(x.id); }

const notYet = g.bridge.start;
/** Opens a whole report in the editor. On Home the editor isn't loaded yet, and going to Reports loads it. */
function startReport(spec: Spec) {
  carry = Date.now() + 15000;
  if (g.bridge.start === notYet) { g.go("reports"); const until = Date.now() + 15000, wait = () => { if (g.bridge.start !== notYet) { carry = Date.now() + 8000; g.bridge.start(spec); } else if (Date.now() < until) setTimeout(wait, 80); else g.toast(t().failed); }; setTimeout(wait, 80); return; }
  const b = g.bridge as typeof g.bridge & { start?: (s: Spec) => void }; if (b.start) return b.start(spec);
  const key = g.model.value?.reports.find((r) => r.availability === "now")?.key, old = openReport.value; if (!key) return;
  b.template(key, null, spec.campaign); const until = Date.now() + 5000;
  const wait = () => { const r = openReport.value; if (r && r !== old && r.savedId === null && r.spec.basedOn === key) r.change(() => ({ ...spec, id: "" })); else if (Date.now() < until) setTimeout(wait, 60); }; setTimeout(wait, 60);
}
const campOf = (s: Section) => { const v = s.query.filters?.find((f) => f.dimension === "campaign")?.value; return typeof v === "string" ? v : ""; };
/** The figures of one answer that can stand in one report: all about the same campaign, the open report's own if there is one. */
export function together(l: Section[]): Section[] { const camp = (!reading.value && openReport.value?.spec.campaign) || l.map(campOf).find(Boolean); return camp ? l.filter((s) => campOf(s) === camp) : []; }
/** What a part keeps of its own limits, once the report gives the campaign and the person's area. */
function own(sec: Section, given: Spec["filters"]) { const area = new Set((person.value.code ?? "").split("|")), l = (sec.query.filters ?? []).filter((f) => f.dimension !== "campaign" && !area.has(String(f.value)) && !given.some((o) => o.dimension === f.dimension && JSON.stringify(o.value) === JSON.stringify(f.value))); const { filters: _, ...q } = sec.query; return { ...sec, id: g.uid(), note: sec.note ?? "", query: l.length ? { ...q, filters: l } : q, ...(sec.query.time ? { ownDates: true } : {}) } as Section; }
const asReport = (l: Section[]) => { const camp = campOf(l[0]); return newSpec({ title: `${camp}, ${l[0].title}`, campaign: camp, audience: person.value.role === "partner" ? "partner" : "internal", filters: [{ dimension: "campaign", op: "eq", value: camp }], sections: l.map((s) => own(s, [])) }); };
/** From a reading page: the answer's figures become a draft of the person's own, opened in the editor with the chat beside it. */
export async function makeDraft(l: Section[]) { try { sessionStorage.setItem("cr.chat.open", "1"); } catch { /* the panel then opens with one more tap */ } await toDraft(asReport(l)); return true; }
/** The whole answer becomes a report, or goes into the open one. No AI: the same figures, asked for again by the report itself. */
export function makeReport(l: Section[]): "in" | "new" {
  const r = openReport.value, camp = campOf(l[0]);
  if (r && r.spec.campaign === camp) { const [id] = r.add(l.map((s) => own(s, r.spec.filters)), r.selected); requestAnimationFrame(() => document.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "center" })); return "in"; }
  startReport(asReport(l));
  if (covers()) isOpen.value = false; return "new";
}
/** An answer becomes a part. The report's own campaign and area are added there, so they are left out here. */
export function addAnswer(sec: Section): "in" | "new" {
  const r = openReport.value, area = new Set((person.value.code ?? "").split("|")), camp = String(sec.query.filters?.find((f) => f.dimension === "campaign")?.value ?? openPlace.value.campaign);
  const keep = (own: Spec["filters"]) => { const l = (sec.query.filters ?? []).filter((f) => f.dimension !== "campaign" && !area.has(String(f.value)) && !own.some((o) => o.dimension === f.dimension && JSON.stringify(o.value) === JSON.stringify(f.value))); const { filters: _, ...q } = sec.query; return l.length ? { ...q, filters: l } : q; };
  const { id: _, ...x } = sec;
  if (r && (!camp || r.spec.campaign === camp)) { const [id] = r.add([{ ...x, note: x.note ?? "", query: keep(r.spec.filters) }], r.selected); requestAnimationFrame(() => document.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "center" })); return "in"; }
  carry = Date.now() + 8000; g.bridge.add([{ ...x, id: g.uid(), note: x.note ?? "", query: keep([]) } as any], x.title, camp, g.home.value); if (covers()) isOpen.value = false; return "new";
}
