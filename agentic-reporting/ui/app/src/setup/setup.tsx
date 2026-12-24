/** @jsxImportSource preact */
/* One report type: what is in it, who gets it and when, and the real file beside them. */
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Crumbs, Dialog, Loading, Problem, useRead } from "./bits.tsx";
import { type Filled, type Plan, before, filledIn, forChat, stepOf } from "./fill.ts";
import { DAYS, Refused, cap, datesText, get, lastly, howOften, list, longDay, low, often, outside, post, unsaved, type Channel, type Dates, type Saved, type Section, type Send, type Setup, type Spec, type Titles, type Type, type When } from "./net.ts";
import { Preview } from "./preview.tsx";
import { ToSuperset } from "./superset.tsx";
import { badDay, going, upNext } from "./going.ts";
import { Why, useParts } from "./why.tsx";
import { Changed, useEditing } from "./words.tsx";
import { Outline } from "./outline.tsx";
import { after, between, run, type Op } from "../ops.ts";
import { Editor as OldEditor } from "../Editor.tsx";
import type { Saved as KeptReport } from "../store.ts";
import "./setup.css";
import { PartSettings } from "../edit/PartSettings.tsx";
import { openReport } from "../openReport.ts";
import { usePack } from "../lib.ts";
import { adopt } from "../adopt.ts";
import type { Spec as AppSpec } from "../types.ts";

const HOW: [When["type"], string][] = [["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["campaign_days", "Every campaign day"], ["end_of_cycle", "At the end of each cycle"], ["once", "Once, now"]];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
/** Which days one report is about, counted back from the last day with data at each sending. */
const COVERS: [number, string][] = [[1, "The last day"], [7, "The last 7 days"], [30, "The last 30 days"], [0, "The whole campaign so far"]];
const covered = (n: number, d: Setup) => (n === -1 ? d.ownDates ?? null : lastly(n, d.lastDay));
const covers = (w: When, n: number) => (n === -1 ? "These dates were chosen for this report. It always covers the same days." : w.type === "once" ? (n === 0 ? "It covers the campaign from its first day." : n === 1 ? "It covers the last day with data." : `It covers the last ${n} days with data.`) : n === 1 ? (w.type === "daily" || w.type === "campaign_days" ? "Each report covers the day before, or the last day with data if that day has none." : "Each report covers the last day with data.") : n ? `Each report covers the last ${n} days with data.` : "Each report covers the campaign from its first day.");
/** What each way of sending can carry. Only email is connected. */
const FORMATS: Record<string, [string, string, string?][]> = {
  email: [["link", "Interactive report (link)", "Opens in the browser. No file attached"], ["pdf", "PDF"], ["docx", "Word"], ["xlsx", "Excel"]],
  whatsapp: [["pdf", "PDF"], ["message", "Short message with a link"]], sms: [["line", "One line with a link"]],
};
const AS: Record<string, string> = { link: "a link", pdf: "a PDF", docx: "a Word file", xlsx: "an Excel file" }, as = (l: string[]) => (l.some((f) => AS[f]) ? `as ${list(l.map((f) => AS[f] ?? f))}` : "");
/** What goes to others right now is only a link: that is the sharing service's rule, and it holds for everyone in that email. */
const LINK_NOW = "A link is sent now. Files come with scheduled reports.", linkOnly = (p: Plan, me: string) => p.when.type === "once" && !p.when.date && p.to.some((k) => k !== me);
const planned = (d: Setup): Plan => {
  const s = main(d.sends), p = d.partnerSends[0], w = (s ?? p)?.when;
  return { to: s?.to ?? [], partner: !!p, yes: d.yes, last: w?.range?.last ?? (d.ownDates ? -1 : w ? 0 : d.type.usual), formats: (s ?? p)?.formats?.some(Boolean) ? (s ?? p)!.formats!.filter(Boolean) : [(s ?? p)?.format ?? "pdf"], when: w && w.type !== "condition" && w.type !== "once" ? { type: w.type, time: w.time, ...(w.type === "weekly" && { weekday: w.weekday }), ...(w.type === "monthly" && { monthDay: w.monthDay }), endsOn: w.endsOn ?? d.lastDays[0] } : !d.lastDays.length ? { type: "once", time: "07:00" } /* the campaign is over: there is nothing left to repeat */ : d.type.usual === 1 ? { type: "daily", time: "07:00", endsOn: d.lastDays[0] } : { type: "weekly", weekday: "monday", time: "07:00", endsOn: d.lastDays[0] } };
};
/** Everything that is kept when the report is saved. */
const texts = (s: Spec) => { const { id: _i, sections, ...x } = s as Spec & { id?: string }; return JSON.stringify([Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)), sections.map(({ covers: _c, ...p }: Section & { covers?: unknown }) => p)]); };
const tomorrow = () => new Date(Date.now() + 864e5).toISOString().slice(0, 10);
/** Others get it from tomorrow on; to oneself it can still go today. */
const firstDay = (d: Setup, to: string[]) => (d.me.id === to.join() ? undefined : tomorrow());
/** Setting up changes one schedule. Alerts, such as "a facility falls below 70%", are listed and left alone. */
const main = (l: Send[]) => l.find((s) => s.when.type !== "condition" && s.when.type !== "once");

export function SetUp({ id, look, start }: { id: string; look?: boolean; start: string }) {
  // r_...: one report by its number, as the editor names it. Another campaign, or no draft any more, means the type again.
  const own = id.startsWith("r_"), [campaign, setCampaign] = useState(start), { d, e, again } = useRead<Setup>(own ? `setup?report=${encodeURIComponent(id)}` : `setup?type=${encodeURIComponent(id)}${campaign ? `&campaign=${encodeURIComponent(campaign)}` : ""}`);
  return <div class="dg-main">
    {e ? <><Crumbs at={[["Home", "#/home"], ["Templates", "#/templates"], [e.soon ? "Report" : "Not found"]]} /><Problem e={e} again={again} /></> : !d ? <Loading what="Opening the report" /> : <Open key={d.campaign + (d.saved?.id ?? "")} d={d} look={!!look} pick={own ? (c) => { location.hash = `#/setup/${d.type.id}?campaign=${encodeURIComponent(c)}`; } : setCampaign} anew={own ? () => { location.hash = `#/setup/${d.type.id}`; } : again} />}
  </div>;
}

/** An open report as main.tsx holds it: a saved one, an unfinished one, or one just started. What changes is kept as unfinished by itself. */
type OpenHere = { start: AppSpec; savedStart: KeptReport | null; fresh: boolean; send?: boolean; draftId: string; onHome: () => void; onDraft: (s: AppSpec | null, saved: KeptReport | null) => void; onKeep: (s: AppSpec, saved: KeptReport | null) => void };
/** The one page to change a report on. Whoever may not set reports up gets what they always had. */
export function EditReport(o: OpenHere) {
  const kept = o.savedStart?.where === "service" ? o.savedStart : null, { d, e, again } = useRead<Setup>(kept ? `setup?report=${encodeURIComponent(kept.id)}` : `setup?loose=1&campaign=${encodeURIComponent(o.start.campaign)}`);
  useEffect(() => { document.body.classList.add("dg-focused"); return () => document.body.classList.remove("dg-focused"); }, []);
  const page = (x: ComponentChildren) => <div class="dg-page setup one"><div class="dg-main">{x}</div></div>;
  if (e) return page(<><Crumbs at={[["Home", "#/home"], ["Reports", "#/reports"], [o.start.title]]} /><Problem e={e} again={again} /></>);
  if (!d) return page(<Loading what="Opening the report" />);
  if (!d.can.may || !d.editText) return <OldEditor {...o} />;
  const saved = d.saved && kept ? { id: kept.id, version: kept.version } : null;
  return page(<Open d={{ ...d, spec: o.start as Spec, saved }} look={false} pick={() => {}} anew={o.onHome} here={o} />);
}

type Step = { spec: Spec; plan?: Partial<Plan> };
function Open({ d, look, pick, anew, here }: { d: Setup; look: boolean; pick: (c: string) => void; anew: () => void; here?: OpenHere }) {
  const [spec, setSpec] = useState<Spec>(d.spec), [past, setPast] = useState<Step[]>([]), [later, setLater] = useState<Step[]>([]), [sel, setSel1] = useState<string | null>(null), [begun, setBegun] = useState<string | null>(null), [adding, setAdding] = useState(false), [naming, setNaming] = useState(false), [isDraft, setIsDraft] = useState(!!d.draft), [sup, setSup] = useState(false);
  const [tab, setTab] = useState<"setup" | "check">("setup"), [col, setCol] = useState(look ? 1 : 0), [step, setStep] = useState(0), [fold, setFold] = useState({ what: look, set: look }), [mark, setMark] = useState<string | null>(null), [numbers, setNumbers] = useState(true), [dates, setDates] = useState<Dates | null>(null), [upTo, setUpTo] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved | null>(d.saved), [kept, setKept] = useState(() => (here ? here.savedStart && d.saved ? texts((here.start === here.savedStart.spec ? d.spec : here.savedStart.spec) as Spec) : "" : texts(d.spec))), [sends, setSends] = useState({ own: d.sends, partner: d.partnerSends });
  const [plan, setPlan] = useState<Plan>(() => planned(d)), [was, setWas] = useState(() => JSON.stringify(planned(d))), [version, setVersion] = useState(d.type.version), [offered, setOffered] = useState(d.type.offered), [first1, setFirst1] = useState<string | null>(null), [busy, setBusy] = useState(""), [msg, setMsg] = useState<{ kind: string; text: string; more?: string[]; link?: string; page?: string } | null>(null);
  const parts = spec.sections, asIs = texts(spec), partsChanged = asIs !== kept, changed = partsChanged || JSON.stringify(plan) !== was, live = [...sends.own, ...sends.partner].some((s) => s.active && s.when.type !== "condition" && s.when.type !== "once");
  useEffect(() => { unsaved.current = d.can.may && (here ? JSON.stringify(plan) !== was : changed); return () => { unsaved.current = false; }; }, [changed]);
  /** What the person picked themselves. The part marked at the start only shows its buttons: the chat and "Add a Section" don't go by it. */
  const setSel = (id: string | null) => { setBegun(null); setSel1(id); }, chosen = sel === begun ? null : sel;
  const lastSaved = useRef(d.saved ? planned(d).last : 0);
  const share1 = [...plan.to, ...(plan.partner ? ["role:partner"] : [])], ask = JSON.stringify([saved?.id, plan.when, plan.last, share1]);
  useEffect(() => { // when the first one goes, in the sharing service's own words
    setFirst1(null); if (d.quiet || !saved || !share1.length || !d.can.may || plan.when.type === "once") return; const c = new AbortController(), t = setTimeout(() => post<{ startNote: string | null }>("next", { report: saved.id, when: { ...plan.when, ...(plan.last > 0 && { range: { last: plan.last } }) }, to: share1 }, c.signal).then((x) => setFirst1(x.startNote), () => {}), 400);
    return () => { clearTimeout(t); c.abort(); };
  }, [ask]);
  /** Every change to the report ends here, from the list, the page, the keyboard or the chat: one step back, and what was undone before is gone. */
  const typing = useRef(""), change = (n: Spec, was?: Partial<Plan>, key = "") => { if (n === spec && !was) return; if (!key || key !== typing.current) setPast([...past.slice(-30), { spec, ...(was && { plan: was }) }]); typing.current = key; setLater([]); setSpec(n); setMsg(null); };
  /** The settings of the chosen part stand where the settings of the sending are, until Done or another part. */
  const pack = usePack() as ReturnType<typeof usePack> | null, [more, setMore] = useState<string | null>(null), partOpen = pack && tab === "setup" && more === sel ? parts.find((p) => p.id === more) : undefined, moreOf = (id: string) => { setSel(id); setMore(id); setCol(2); setFold((f) => ({ ...f, set: false })); };
  const act = (o: Op) => change(run(spec as AppSpec, o) as Spec);
  const editing = useEditing(spec, d.changedTexts, d.me, (n) => change(n));
  const back = (from: Step[], setFrom: (l: Step[]) => void, to: Step[], setTo: (l: Step[]) => void) => { const p = from.at(-1); if (!p || editing.held.current) return; editing.pick(null); setFrom(from.slice(0, -1)); setTo([...to.slice(-30), { spec, ...(p.plan && { plan: Object.fromEntries(Object.keys(p.plan).map((k) => [k, plan[k as keyof Plan]])) as Partial<Plan> }) }]); setSpec(p.spec); if (p.plan) setPlan({ ...plan, ...p.plan }); };
  const undo = () => back(past, setPast, later, setLater), redo = () => back(later, setLater, past, setPast), hands = useRef({ undo, redo }); hands.current = { undo, redo };
  useEffect(() => { if (!d.can.may) return; const f = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== "z" && k !== "y") || (e.target as Element).closest?.("input, textarea, select, [role=dialog], dialog")) return; e.preventDefault(); (k === "y" || e.shiftKey ? hands.current.redo : hands.current.undo)(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  const take = (p: Plan) => { setPlan(p); setMsg(null); };
  /** Kept as unfinished with every change, and no longer once it is saved. */
  const whole = (): KeptReport | null => (saved ? { ...here?.savedStart, id: saved.id, version: saved.version, title: spec.title, spec: spec as AppSpec, where: "service", right: here?.savedStart?.right ?? "own", versions: [], template: false, updatedAt: "" } as KeptReport : null);
  useEffect(() => { if (!here) return; here.onKeep(spec as AppSpec, whole()); if (partsChanged ? past.length + later.length : saved) here.onDraft(partsChanged ? spec as AppSpec : null, whole()); }, [asIs, kept, saved]);
  /** Layout, ideas, borrowing, history and downloads: the same report, over this page, and back as one step. */
  const [deep, setDeep] = useState<{ spec: AppSpec; saved: KeptReport | null } | null>(null), after1 = useRef<{ spec: AppSpec; saved: KeptReport | null } | null>(null);
  const up = () => { const x = after1.current; setDeep(null); after1.current = null; if (!x) return; if (x.saved && x.saved.version !== saved?.version) { setSaved({ id: x.saved.id, version: x.saved.version } as Saved); setKept(texts(x.saved.spec as Spec)); } if (JSON.stringify(x.spec) !== JSON.stringify(spec)) change(x.spec as Spec); };
  /** What the chat suggested and the person accepted goes in like their own clicks, in one step back: still to be checked, saved and sent by them. */
  const fill = (n: Spec, f?: Filled) => { change((between(spec as AppSpec, n as AppSpec)?.reduce(run, spec as AppSpec) as Spec | undefined) ?? n, f && before(plan, f)); if (f) { setPlan(filledIn(plan, f, d.me.id)); setStep(stepOf(f)); setFold((x) => ({ ...x, set: false })); } };
  const offers = () => ({ formats: FORMATS.email!.map(([f]) => f).filter((f) => d.channels.some((c) => c.key === "email" && c.connected && c.formats.includes(f)) && d.can.files[f] !== false && (!d.sending?.together?.length || d.sending.together.length < 2 || d.sending.together.includes(f))), when: HOW.map(([k]) => k), times: TIMES, last: COVERS.map(([n]) => n), tomorrow: tomorrow() });

  // What is open here, for the chat: it proposes, and an accepted proposal comes back as one change.
  const nowOpen = useRef({ change, undo, spec, fill }); nowOpen.current = { change, undo, spec, fill };
  useEffect(() => { if (!d.can.may || d.quiet || deep) return; const o = nowOpen, app = spec as AppSpec;
    openReport.value = { spec: app, view: app, savedId: saved?.id ?? null, selected: tab === "check" ? mark : chosen, select: tab === "check" ? setMark : setSel, change: (fn: (x: AppSpec) => AppSpec) => o.current.change(fn(o.current.spec as AppSpec) as Spec), undo: () => o.current.undo(), take: (to, l) => (pack ? adopt(pack, app, to, l) : to),
      add: (l, at) => { const made = l.map((s, i) => ({ ...s, id: `c${Date.now().toString(36)}${i}` })) as AppSpec["sections"], x = o.current.spec as AppSpec, before = at ? after(x, at) : null; o.current.change(made.reduce((y, part) => run(y, { op: "add", part, before }), x) as Spec); return made.map((s) => s.id); },
      setup: { offers: () => forChat(d, plan, offers()), fill: (n, f) => o.current.fill(n as Spec, f), checking: tab === "check" } };
  }, [spec, saved, chosen, mark, tab, plan, deep]);
  useEffect(() => () => { openReport.value = null; }, []);

  const s0 = main(sends.own), mute = s0?.active && s0.channel && s0.channel !== "email" ? d.channels.find((c) => c.key === s0.channel)?.label ?? s0.channel : null, p0 = main(sends.partner), nobody = !plan.to.length && !plan.partner;
  const body = () => ({ type: d.type.real, campaign: d.campaign, spec, title: d.title, version, changed: partsChanged || plan.last !== lastSaved.current, last: plan.last, titlesForPartners: plan.yes, titleChanged: JSON.stringify(plan.yes) !== JSON.stringify((JSON.parse(was) as Plan).yes), saved, to: plan.to, partner: plan.partner, when: plan.when, format: plan.formats[0], formats: plan.formats, ...(yesTo.current.length && { typedOk: yesTo.current }), scheduleId: s0?.id, partnerSend: p0 && { id: p0.id, reportId: p0.reportId } });
  const newest = useRef<Saved | null>(null), fresh = async () => { const of = newest.current?.id ?? saved?.id, n = await get<Setup>(of ? `setup?report=${encodeURIComponent(of)}` : `setup?type=${encodeURIComponent(d.type.id)}&campaign=${encodeURIComponent(d.campaign)}`); setSends({ own: n.sends, partner: n.partnerSends }); setIsDraft(!!n.draft); return n; };
  async function doing(what: string, f: () => Promise<void>) {
    setBusy(what); setMsg(null);
    try { await f(); } catch (x) { const r = x as Refused; if (r.saved) { setSaved(r.saved); setKept(asIs); await fresh().catch(() => {}); } setMsg({ kind: "error", text: r.code === "CONFLICT" || r.code === "VERSION" ? "Someone saved this report since you opened it. Reload the page to see their version." : r.message }); }
    setBusy("");
  }
  const kept1 = (v: Saved) => { newest.current = v; setSaved(v); setKept(asIs); lastSaved.current = plan.last; };
  /** A type of one's own is changed together with the report made from it, so they never differ. */
  const keepType = async () => { if (!d.type.own || !partsChanged) return; const r = await post<{ version: number }>("type/save", { type: d.type.real, version, campaign: d.campaign, spec }); setVersion(r.version); };
  const saveType = () => (!keepFor() ? undefined : doing("type", async () => { const r = await post<{ version: number; saved: Saved | null }>("type/save", body()); setVersion(r.version); setKept(asIs); if (r.saved) kept1(r.saved); setMsg({ kind: "success", text: "Your report type is saved." }); }));
  const offer = () => doing("offer", async () => { const r = await post<{ offered: boolean }>("type/offer", { type: d.type.real, on: !offered }); setOffered(r.offered); setMsg({ kind: "success", text: r.offered ? "Everyone in the campaign team can now use this type." : "Only you can use this type now." }); });
  const remove = () => { if (!confirm(`Remove the report type “${d.type.title}”? Reports already made from it stay.`)) return; return doing("remove", async () => { await post("type/remove", { type: d.type.real }); unsaved.current = false; location.hash = "#/templates"; }); };
  const dropDraft = () => { if (!saved || !confirm(`Delete this draft of “${spec.title}”? Your changes to it are lost. The template stays.${d.can.superset ? " A dashboard made from it in Superset stays too." : ""}`)) return; return doing("drop", async () => { await post("draft/remove", { id: saved.id }); unsaved.current = false; anew(); }); };
  /** A number somebody typed reaches every reader, also those who may not see such figures on the page. The writer says yes to that, each time. */
  const yesTo = useRef<string[]>([]), sure = (to: string[]) => { const typed = editing.changes.filter((c) => c.typed), known = new Map([...d.groups, ...d.names].map((x) => [x.key, x.away])), away = to.some((k) => k !== d.me.id && k !== "role:partner" && known.get(k) !== false); const ok = !typed.length || !away || confirm(`This report has ${typed.length === 1 ? "a text with a number" : `${typed.length} texts with numbers`} you typed. Some of the people who get it may not see all of your area's figures.\n\n${typed.map((c) => `${c.what}: ${c.now.slice(0, 200)}`).join("\n")}\n\nGo on?`); yesTo.current = ok && away ? typed.map((c) => c.now) : []; return ok; };
  /** Whatever saves the report changes it for everyone a sending goes to. Stopped ones too: the list of reports can start them again without asking. A draft keeps who gets it, so it asks like a plan. */
  const waiting = (but?: Send) => [...sends.own, ...sends.partner].filter((s) => !s.finished && s !== but).flatMap((s) => s.to), keepFor = () => !partsChanged || sure(waiting());
  const save = () => { if (nobody) { toSettings(0); setMsg({ kind: "error", text: "Choose who gets it first." }); return; } if (!sure([...plan.to, ...waiting(s0)])) return;
    return doing("save", async () => { await keepType(); const r = await post<{ saved: Saved; sends: Send[]; leftOut: string[] }>("save", body()); kept1(r.saved); setWas(JSON.stringify(plan)); await fresh();
      setMsg({ kind: "success", text: `${live ? "Saved" : "Started"}. ${first(r.sends)}`, more: r.leftOut.length ? [`${r.leftOut.length} ${r.leftOut.length === 1 ? "part is" : "parts are"} not in the partner version. See why`, ...r.leftOut] : undefined }); }); };
  const first = (l: Send[]) => { const n = l.map((s) => s.next).filter((x) => !!x).sort()[0]; const note = l.map((s) => s.startNote).find((x) => !!x); return note ? `${note} Everything goes to the test inbox.` : n ? `The ${live ? "next" : "first"} one goes on ${longDay(n)}, to the test inbox.` : ""; };
  const draft = () => (!sure([...plan.to, ...waiting(s0)]) ? undefined : doing("draft", async () => { await keepType(); const r = await post<{ saved: Saved; plan: boolean }>("draft", body()); kept1(r.saved); if (r.plan) setWas(JSON.stringify(plan)); await fresh();
    setMsg({ kind: "success", text: r.plan ? "Saved as a draft, with who gets it and when. Nothing is sent until you schedule it." : nobody ? "Saved as a draft. Nothing is sent." : "What is in the report is saved as a draft. Who gets it and when are only kept once you schedule it." }); }));
  useEffect(() => { if (msg && msg.kind !== "info") scrollTo({ top: 0 }); }, [msg]);
  /** What was sent, for as long as nothing changes: said beside the button, which until then can't send the same again. */
  const [sentAs, setSentAs] = useState<{ key: string; text: string } | null>(null), keyOf = (p: Plan) => JSON.stringify([spec, p.to, p.partner, p.when, p.formats, p.last]), sentNow = sentAs?.key === keyOf(plan) ? sentAs.text : null;
  const once = () => { if (nobody) { toSettings(0); setMsg({ kind: "error", text: "Choose who gets it first." }); return; } const no = badDay(plan.when.date, firstDay(d, plan.to), d.lastDays[0], longDay); if (no) { toSettings(1); setMsg({ kind: "error", text: no }); return; }
    if (!plan.when.date && !confirm(`Send this report now, to ${list(names)}?`)) return; if (!sure([...plan.to, ...waiting()])) return;
    return doing("save", async () => { await keepType(); const r = await post<{ saved: Saved; planned?: string; again: boolean; sent: number; of: number; wait: string | null; page: string | null; why: string[]; leftOut?: string[] }>("once", body()); const done = r.of > 0 && r.sent === r.of, none = !r.of && !!r.leftOut?.length; kept1(r.saved); const then = s0 ? planned({ ...d, sends: sends.own, partnerSends: sends.partner }) : plan; if (s0) setPlan(then); else setWas(JSON.stringify(plan)); // nothing is left unsaved
      if (r.planned) { await fresh(); return setMsg({ kind: "success", text: `Planned. It is sent once, on ${longDay(plan.when.date!)} at ${plan.when.time}.${live ? " The regular sending stays as it is." : ""}` }); }
      if (r.again || r.wait || done) setSentAs({ key: keyOf(then), text: r.again ? "You sent this a moment ago." : r.wait ? going(r.wait, r.sent, r.of)! : r.leftOut?.length ? `Sent to ${r.of} ${r.of === 1 ? "person" : "people"}.` : `Sent to ${list(names)}.` });
      setMsg(r.again ? { kind: "info", text: "You sent this a moment ago. Wait a minute to send it again." } : r.wait ? { kind: "info", text: going(r.wait, r.sent, r.of)! } : done ? { kind: "success", ...(r.leftOut?.length && { more: [`${r.leftOut.length} left out. See why`, ...r.leftOut] }), text: `Sent to ${r.of} ${r.of === 1 ? "person" : "people"}${linkOnly(plan, d.me.id) ? " as a link" : ""}, through the test inbox. It is sent only this once.${live ? " The regular sending stays as it is." : ""}`, page: r.page ?? undefined } : { kind: "error", text: r.sent ? `Sent to ${r.sent} of ${r.of}. Sending it again reaches all ${r.of}, also those who have it.` : none ? "Nobody got it: everyone you chose was left out." : "Nobody got it.", ...((r.why.length || none) && { more: ["See why", ...r.why, ...(r.leftOut ?? [])] }) }); }); };
  const test = () => (!keepFor() ? undefined : doing("test", async () => { await keepType(); const r = await post<{ saved: Saved; status: string; wait: string | null; open: string | null; again: boolean; attached: boolean; page: string | null }>("test", body()); kept1(r.saved);
    setMsg(r.again ? { kind: "info", text: "You sent yourself this a moment ago. Wait a minute to send it again.", link: r.open ?? undefined } : r.wait ? { kind: "info", text: going(r.wait)!, link: r.open ?? d.testInbox ?? undefined } : r.status === "sent" ? { kind: "success", text: r.attached ? `A test is in the ${outside.value ? "team's " : ""}test inbox, addressed to you. Nobody else got it.` : `A test is in the ${outside.value ? "team's " : ""}test inbox, but the file could not be attached.`, link: r.open ?? d.testInbox ?? undefined, page: r.page ?? undefined } : { kind: "error", text: "The test did not arrive. Try again." }); }));
  const pause = (active: boolean) => doing("pause", async () => { await post("pause", { ids: [s0, p0].filter((s) => !!s).map((s) => s!.id), active }); const n = await fresh(), p = planned({ ...d, sends: n.sends, partnerSends: n.partnerSends }); setPlan(p); setWas(JSON.stringify(p)); setMsg({ kind: "success", text: active ? "Sending again." : "Stopped. Nothing more is sent until you start it again." }); });

  const names = [...(plan.to.includes(d.me.id) ? ["you"] : []), ...d.groups.filter((g) => plan.to.includes(g.key)).map((g) => low(g.label)), ...plan.to.filter((k) => k !== d.me.id && !k.startsWith("role:")).map((k) => (d.names.find((x) => x.key === k)?.person ? nameOf(d, k) : low(nameOf(d, k)))), ...(plan.partner ? ["partners"] : [])];
  const toSettings = (n: number) => { setTab("setup"); setCol(2); setStep(n); setFold((f) => ({ ...f, set: false })); };
  const now = plan.when.type === "once", order = parts.map((p) => p.id), why = useParts(spec, dates, tab === "check"), about = tab === "check" ? mark : sel, go = (t: "setup" | "check") => { setTab(t); scrollTo(0, 0); };
  const Tab = ({ k, n, t, s }: { k: "setup" | "check"; n: number; t: string; s: string }) => <button role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="desk" tabIndex={tab === k ? 0 : -1} onClick={() => go(k)} onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const o = k === "setup" ? "check" : "setup"; go(o); document.getElementById(`tab-${o}`)?.focus(); } }}><span class="mk" aria-hidden="true">{n}</span><span><b>{t}</b><small>{s}</small></span></button>;
  return <>
    {deep && createPortal(<OldEditor key="more" within start={deep.spec} savedStart={deep.saved} fresh={false} draftId={here?.draftId ?? "more"} onHome={up} onDraft={(s, v) => here?.onDraft(s, v)} onKeep={(s, v) => { after1.current = { spec: s, saved: v }; if (!here && texts(s as Spec) !== kept) unsaved.current = true; }} />, document.getElementById("main")!)}
    <div class="page1" hidden={!!deep}>
    <div class="head"><Crumbs at={[["Home", "#/home"], here ? ["Reports", "#/reports"] : ["Templates", "#/templates"], [d.type.title || spec.title]]} />
      <div class="dg-row su-top"><h1 class="dg-title" tabIndex={-1}>{d.type.title || spec.title}</h1><p class="q">{[d.type.answers, ...d.can.limits].join(" ")}</p></div></div>
    {!d.can.may && <div class="dg-alert"><strong>You can look, but not change</strong><p>{d.can.why}</p></div>}
    {msg && <div class="dg-alert" data-kind={msg.kind} role={msg.kind === "error" ? "alert" : "status"}><strong>{msg.text}</strong>{msg.more && <details><summary>{msg.more[0]}</summary><ul>{msg.more.slice(1).map((m) => <li>{m}</li>)}</ul></details>}{msg.link && <a class="dg-link" href={msg.link} target="_blank" rel="noreferrer">Open the test email</a>}{msg.page && <a class="dg-link" href={msg.page} target="_blank" rel="noreferrer">Open the report as a page</a>}</div>}
    <div class="folder"><div class="su-tabs"><div role="tablist" aria-label="Set up, then check"><Tab k="setup" n={1} t="Setup" s="Sections, recipients and timing" /><Tab k="check" n={2} t="Validate" s="Check where each number comes from" /></div><div class="dg-row dg-push topr"><label class="dg-field camp"><span class="dg-label">Campaign</span><select class="dg-input" value={d.campaign} onChange={(e) => { if (changed && !confirm("Leave without saving your changes?")) { e.currentTarget.value = d.campaign; return; } pick(e.currentTarget.value); }}>{d.campaigns.map((c) => <option value={c.id}>{c.label}</option>)}</select></label>
          {d.can.newType && <button class="dg-btn" onClick={() => setNaming(true)}>Save as Template</button>}</div></div>
    <div class="desk" id="desk" role="tabpanel" aria-labelledby={`tab-${tab}`} data-tab={tab} data-col={col} data-what={fold.what ? "off" : undefined} data-set={fold.set ? "off" : undefined}>
      {tab === "setup" && <div class="su-seg su-cols" role="group" aria-label="Show">{["Sections", "Preview", "Settings"].map((t, i) => <button aria-pressed={col === i} onClick={() => setCol(i)}>{t}</button>)}</div>}
      <section class="dg-card what" aria-label="Sections"><div class="dg-row"><h2 class="dg-h3">Sections</h2><span class="q dg-push">{parts.length}</span><button class="icon fold" aria-expanded={!fold.what} aria-label={fold.what ? "Show the sections" : "Fold the sections away"} onClick={() => setFold({ ...fold, what: !fold.what })}><span class="dg-i" data-i="down" data-turn={fold.what ? "right" : "left"} /></button></div>
        <div class="in"><Parts parts={parts} sel={sel} may={d.can.may && !d.quiet} pick={setSel} run={act} />
        {d.can.may && !d.quiet && <div class="dg-row"><button class="dg-btn dg-btn-small" onClick={() => setAdding(true)}>Add a Section</button></div>}
        {d.type.own && <div class="own"><h3 class="dg-h3">Your own template</h3>
          <button class="dg-btn dg-btn-small l" disabled={!!busy || !partsChanged} onClick={saveType}>{busy === "type" ? "Saving" : partsChanged ? "Save Template" : "Saved"}</button>
          <label class={`ck${d.can.offer ? "" : " su-off"}`}><input type="checkbox" checked={offered} disabled={!d.can.offer || !!busy} onChange={offer} /><span>Offer it to the campaign team<small>{d.can.whyOffer ?? "Everyone in the team can then set it up for themselves"}</small></span></label>
          <button class="dg-btn dg-btn-text dg-btn-small l" disabled={!!busy} onClick={remove}>Remove Template</button></div>}
        {d.type.waiting.length > 0 && <p class="q">Not in the data yet: {list(d.type.waiting.map((x, i) => (i ? low(x) : x)))}.</p>}</div>
      </section>
      <section class="prev" aria-label="Preview">{d.quiet ? <Outline spec={spec} part={about} check={{ on: tab === "check", show: numbers, set: setNumbers, sel: mark, pick: (id) => setMark(mark === id ? null : id) }} /> : <Preview spec={spec} usual={look && !changed && !saved ? null : covered(plan.last, d)} rounds={d.rounds} part={about} asOf={d.asOf} place={d.place ?? null} as={d.me.label} format={plan.formats.includes("pdf") ? "pdf" : plan.formats[0]!} check={{ on: tab === "check", show: numbers, set: setNumbers, sel: mark, pick: (id) => setMark(mark === id ? null : id) }} words={d.editText ? { e: editing, own: d.type.own, run: act, pick: setSel, begin: (id) => { setBegun(id); setSel1(id); }, edit: () => { go("setup"); setCol(1); }, add: (id) => { setSel(id); setAdding(true); }, more: pack ? moreOf : undefined, undo: past.length ? undo : null, redo: later.length ? redo : null } : null} onDates={setDates} onUpTo={setUpTo} />}{tab === "check" && d.editText && !d.quiet && <Changed e={editing} show={(at) => { go("setup"); setCol(1); setSel(at.includes(".") ? at.slice(0, at.lastIndexOf(".")) : null); editing.pick(at); }} />}</section>
      {tab === "check" && <Why parts={why.parts} at={why.at} spec={spec} dates={dates} e={why.e} again={why.again} sel={mark} order={order} upTo={upTo} close={() => setMark(null)} />}
      <section class="dg-card set" aria-label={partOpen ? "Settings of the section" : "Settings"}>{partOpen ? <PartSettings part={partOpen as AppSpec["sections"][number]} spec={spec as AppSpec} say={(text) => setMsg({ kind: "info", text })} change={(n, key) => change(n as Spec, undefined, key)} done={() => { setMore(null); setCol(1); }} /> : <><div class="dg-row"><button class="icon fold" aria-expanded={!fold.set} aria-label={fold.set ? "Show the settings" : "Fold the settings away"} onClick={() => setFold({ ...fold, set: !fold.set })}><span class="dg-i" data-i="down" data-turn={fold.set ? "left" : "right"} /></button><h2 class="dg-h3">Settings</h2></div>
        <div class="in">{d.can.may ? <Who d={d} spec={spec} note={first1} plan={plan} saved={saved} take={take} step={step} go={setStep} check={() => go("check")} test={test} busy={busy} /> : <ReadOnly sends={[...sends.own, ...sends.partner]} />}
        {d.can.may && live && <button class="dg-btn dg-btn-text dg-btn-small l" disabled={!!busy} onClick={() => pause(false)}>Stop Sending</button>}
        {sends.own.some((s) => s.when.type === "condition" && s.active) && <><hr class="dg-rule" /><h3 class="dg-h3">Alerts</h3>{sends.own.filter((s) => s.when.type === "condition" && s.active).map((s) => <p class="q">{howOften(s)}. This stays as it is.</p>)}</>}</div></>}
      </section>
    </div></div>
    {d.can.may && <div class="dg-actionbar"><p class="sum" role="status">{sentNow && !busy ? <><b>{sentNow}</b> To send it again, change the report or who gets it.</> : mute && !changed ? <><b>This is set to {mute}, which isn't connected, so nothing is sent.</b> Save to send it by email instead.</> : nobody ? <><b>{!saved ? "Not saved yet." : now ? "Not sent yet." : "Not scheduled yet."}</b> Nothing is sent until you {now ? "send" : "schedule"} it.</> : <>{!live && !now && "Not scheduled yet. "}<b>{often(plan.when)}, by email {as(linkOnly(plan, d.me.id) ? ["link"] : plan.formats)},</b> to {list(names)}{!now && plan.when.endsOn && `, until ${longDay(plan.when.endsOn)}`}.</>}{changed || !live ? "" : upNext([...sends.own, ...sends.partner].filter((s) => s.when.type !== "once"), longDay)}{!nobody && !(sentNow && !busy) && linkOnly(plan, d.me.id) && ` ${LINK_NOW}`}{isDraft && saved && !d.quiet && <> <button type="button" class="dg-link" disabled={!!busy} onClick={dropDraft}>{busy === "drop" ? "Deleting" : "Delete Draft"}</button></>}</p>
      <div class="su-acts">{pack && !d.quiet && <button class="dg-btn dg-btn-text" disabled={!!busy} onClick={() => { editing.pick(null); setDeep({ spec: spec as AppSpec, saved: whole() }); scrollTo(0, 0); }}>More Settings</button>}{d.can.superset && !d.quiet && parts.length > 0 && <button class="dg-btn dg-btn-text" disabled={!!busy} onClick={() => (live && changed ? setMsg({ kind: "info", text: "Save your changes first. Then you can open the report in Superset." }) : keepFor() && setSup(true))}>Open in Superset</button>}{!live && !d.quiet && <button class="dg-btn" disabled={!!busy} onClick={draft}>{busy === "draft" ? "Saving" : "Save as Draft"}</button>}
        {now && sentNow && !busy ? <a class="dg-btn dg-btn-primary" href="#/reports">Back to Reports</a> : now ? <button class="dg-btn dg-btn-primary" disabled={!!busy || d.closed || (!!plan.when.date && !changed)} onClick={once}>{plan.when.date ? (busy === "save" ? "Saving" : "Schedule Report") : busy === "save" ? "Sending" : "Send Report"}</button>
          : <button class="dg-btn dg-btn-primary" disabled={!!busy || d.closed || (live && !changed && !mute)} onClick={save}>{busy === "save" ? "Saving" : live ? "Save Changes" : "Schedule Report"}</button>}</div></div>}
    {sup && <ToSuperset draft={!live} had={saved} body={() => ({ ...body(), changed: partsChanged || plan.last !== lastSaved.current })} kept={kept1} onClose={() => setSup(false)} />}
    {naming && <SaveAs d={d} spec={spec} onClose={() => setNaming(false)} />}
    </div>
    {adding && <AddPart d={d} have={parts} onClose={() => setAdding(false)} add={(s) => { const n = { ...s, id: `c${Date.now().toString(36)}` }; act({ op: "add", part: n as AppSpec["sections"][number], before: after(spec as AppSpec, chosen) }); setSel(n.id); setAdding(false); }} />}
  </>;
}

function Parts({ parts, sel, may, pick, run }: { parts: Section[]; sel: string | null; may: boolean; pick: (id: string | null) => void; run: (o: Op) => void }) {
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null), box = useRef<HTMLOListElement>(null);
  const move = (i: number, j: number) => { if (j < 0 || j >= parts.length || i === j) return; run({ op: "move", id: parts[i]!.id, before: parts[j > i ? j + 1 : j]?.id ?? null }); };
  useEffect(() => { box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [sel, parts]);
  if (!parts.length) return <p class="q">Nothing yet. Add a section.</p>;
  return <ol class="parts" ref={box}>{parts.map((p, i) => <li key={p.id} class={`${p.id === sel ? "on" : ""}${over === i && drag !== null ? (drag < i ? " below" : " above") : ""}`} draggable={may}
    onDragStart={(e) => { setDrag(i); e.dataTransfer!.effectAllowed = "move"; }} onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i); }} onDragEnd={() => { setDrag(null); setOver(null); }} onDrop={(e) => { e.preventDefault(); if (drag !== null) move(drag, i); setDrag(null); setOver(null); }}>
    <button class="name" aria-expanded={may ? p.id === sel : undefined} onClick={() => pick(p.id === sel ? null : p.id)}>{p.title || "Untitled part"}</button>
    {may && p.id === sel && <div class="do"><button aria-label={`Move ${p.title} up`} disabled={!i} onClick={() => move(i, i - 1)}>Up</button><button aria-label={`Move ${p.title} down`} disabled={i === parts.length - 1} onClick={() => move(i, i + 1)}>Down</button><button aria-label={`Remove ${p.title}`} onClick={() => { pick(null); run({ op: "remove", id: p.id }); }}>Remove</button></div>}
  </li>)}</ol>;
}

function AddPart({ d, have, add, onClose }: { d: Setup; have: Section[]; add: (s: Section) => void; onClose: () => void }) {
  const { d: t } = useRead<{ types: Type[] }>("types"), [from, setFrom] = useState(d.type.own || !d.type.id ? "t_daily-progress" : d.type.id), { d: l, e, again } = useRead<{ parts: Section[] }>(`parts?from=${encodeURIComponent(from)}&campaign=${encodeURIComponent(d.campaign)}`);
  const inIt = useMemo(() => new Set(have.map((p) => JSON.stringify([p.title, p.query]))), [have]);
  return <Dialog title="Add a section" onClose={onClose}>
    <p class="q">Sections come from the templates you can use. A new one goes after the one you picked, or at the end.</p>
    <label class="dg-field"><span class="dg-label">Take it from</span><select class="dg-input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>{(t?.types ?? [{ id: d.type.id, title: d.type.title }]).slice().sort((a, b) => a.title.localeCompare(b.title)).map((x) => <option value={x.id}>{x.title}</option>)}</select></label>
    {e ? <Problem e={e} again={again} /> : !l ? <Loading what="Getting its parts" /> : <ul class="pickparts">{l.parts.map((p) => { const has = inIt.has(JSON.stringify([p.title, p.query])); return <li><span>{p.title}<small>{{ kpi: "One figure", bar: "Bar chart", line: "Line chart", table: "Table", map: "Map", text: "Words" }[p.show]}</small></span>{has ? <span class="q">Already in it</span> : <button class="dg-btn dg-btn-small" aria-label={`Add ${p.title}`} onClick={() => add(p)}>Add</button>}</li>; })}</ul>}
  </Dialog>;
}

const nameOf = (d: Setup, k: string) => d.names.find((x) => x.key === k)?.label ?? d.groups.find((x) => x.key === k)?.label ?? d.sends.flatMap((s) => s.to.map((x, i) => [x, s.toWords[i]!] as const)).find(([x]) => x === k)?.[1] ?? k;
function Message({ c, id, onClose }: { c: Channel; id: string; onClose: () => void }) {
  const { d, e, again } = useRead<{ text: string; notice: string }>(`message?report=${encodeURIComponent(id)}&channel=${c.key}`);
  return <Dialog title={`${c.label} message, preview only`} onClose={onClose}>{e ? <Problem e={e} again={again} /> : !d ? <Loading what="Writing the message" /> : <><p class="say pre">{d.text}</p><p class="q">{d.notice} It is made from the report as last saved.{!outside.value && " The link works only on our private network."}</p></>}</Dialog>;
}
/** One question for all titles, in the sharing service's words. Nothing ticked means partners see the usual names. */
function PartnerTitles({ spec, yes, set }: { spec: Spec; yes: string[]; set: (l: string[]) => void }) {
  const [t, setT] = useState<Titles | null>(null), [e, setE] = useState(""), key = JSON.stringify([spec.title, spec.sections]);
  useEffect(() => { const c = new AbortController(), w = setTimeout(() => post<Titles>("titles", { spec }, c.signal).then((x) => { setT(x); setE(""); }, (x) => x.name !== "AbortError" && setE(x.message)), 300); return () => { clearTimeout(w); c.abort(); }; }, [key]);
  if (e) return <p class="sub" role="alert">{e} Until this works, partners see the usual titles.</p>;
  if (!t || (!t.titles.length && !t.notShown.length)) return null;
  return <fieldset class="sub">{t.question && <legend>{t.question}</legend>}{t.titles.map((x) => <label class="ck"><input type="checkbox" checked={yes.includes(x.title)} onChange={() => set(yes.includes(x.title) ? yes.filter((y) => y !== x.title) : [...yes, x.title])} /><span>{x.title}<small>If not ticked, they see “{x.instead}”</small></span></label>)}
    {t.notShown.map((x) => <p>{x.why} They see “{x.instead}”.</p>)}</fieldset>;
}
const STEPS = ["Recipient", "Cadence", "Channel"];
function Who({ d, spec, note, plan, saved, take, step, go, check, test, busy }: { d: Setup; spec: Spec; note: string | null; plan: Plan; saved: Saved | null; take: (p: Plan) => void; step: number; go: (n: number) => void; check: () => void; test: () => void; busy: string }) {
  const w = plan.when, when = (x: Partial<When>) => take({ ...plan, when: { ...w, ...x } }), once = w.type === "once", h = useRef<HTMLHeadingElement>(null), first = useRef(true), [message, setMessage] = useState<Channel | null>(null);
  const days = w.endsOn && !d.lastDays.includes(w.endsOn) ? [w.endsOn, ...d.lastDays] : d.lastDays, made = d.madeUpDays[0];
  useEffect(() => { if (first.current) first.current = false; else h.current?.focus({ preventScroll: true }); }, [step]);
  return <>
    <ol class="dots">{STEPS.map((t, i) => <li><button aria-current={i === step ? "step" : undefined} data-done={i < step || undefined} onClick={() => go(i)}><span class="mk">{i + 1}</span>{t}</button></li>)}</ol>
    {step === 0 ? <fieldset class="su-when"><legend class="vh">Recipient</legend><h3 class="dg-h3" ref={h} tabIndex={-1}>Who gets the report</h3><Recipients d={d} plan={plan} take={take} once={once} />{plan.partner && !once && <PartnerTitles spec={spec} yes={plan.yes} set={(yes) => take({ ...plan, yes })} />}
        <p class="q">Everyone gets only the figures of their own area and role.</p></fieldset>
    : step === 1 ? <fieldset class="su-when"><legend class="vh">Cadence</legend><h3 class="dg-h3" ref={h} tabIndex={-1}>When it is sent</h3>
      <label class="dg-field"><span class="dg-label">How often</span><select class="dg-input" value={once && w.date ? "date" : w.type} onChange={(e) => { const v = e.currentTarget.value, type = (v === "date" ? "once" : v) as When["type"]; take({ ...plan, ...(type !== "once" && { last: plan.last <= 0 ? plan.last : { weekly: 7, monthly: 30 }[type as string] ?? (type === "end_of_cycle" ? 0 : 1) }), when: { type, time: w.time, ...(v === "date" && { date: tomorrow(), time: "10:00" }), ...(type === "weekly" && { weekday: w.weekday ?? "monday" }), ...(type === "monthly" && { monthDay: w.monthDay ?? 1 }), ...(type !== "once" && { endsOn: w.endsOn ?? d.lastDays[0] }) } }); }}>{HOW.filter(([k]) => (d.lastDays.length ? !d.quiet || k !== "once" : k === "once" || k === w.type)).map(([k, t]) => <option value={k}>{t}</option>)}{((d.sending?.once && d.lastDays.length > 0) || w.date) && <option value="date">Once, on a date</option>}</select></label>
      
      {once && w.date ? <><div class="su-two"><label class="dg-field"><span class="dg-label">On</span><input class="dg-input" type="date" min={firstDay(d, plan.to)} max={d.lastDays[0]} aria-describedby="once-day" value={w.date} onInput={(e) => e.currentTarget.value && when({ date: e.currentTarget.value })} /></label><label class="dg-field"><span class="dg-label">At</span><select class="dg-input" value={w.time} onChange={(e) => when({ time: e.currentTarget.value })}>{TIMES.map((t) => <option>{t}</option>)}</select></label></div>{badDay(w.date, firstDay(d, plan.to), d.lastDays[0], longDay) && <p class="bad" role="status">{badDay(w.date, firstDay(d, plan.to), d.lastDays[0], longDay)}</p>}<p class="q" id="once-day">It is sent once, then no more. {d.quiet ? "The first possible day is tomorrow." : "Others can get it from tomorrow on."}{plan.partner && " Partners don't get it this way: they need a schedule."}</p></>
        : once ? <p class="q">It is sent as soon as you press “Send Report”, and only that once.{!d.lastDays.length && " This campaign is over, so there is no schedule to choose."}{plan.partner && " Partners don't get it this way: they need a schedule."}</p> : <div class="su-two">{w.type === "monthly" && <label class="dg-field"><span class="dg-label">On</span><select class="dg-input" value={String(w.monthDay)} onChange={(e) => when({ monthDay: e.currentTarget.value === "last" ? "last" : Number(e.currentTarget.value) })}>{Array.from({ length: 28 }, (_, i) => <option value={String(i + 1)}>Day {i + 1}</option>)}<option value="last">Last day</option></select></label>}{w.type === "weekly" && <label class="dg-field"><span class="dg-label">On</span><select class="dg-input" value={w.weekday} onChange={(e) => when({ weekday: e.currentTarget.value })}>{DAYS.map((x) => <option value={x}>{cap(x)}</option>)}</select></label>}
        <label class="dg-field"><span class="dg-label">At</span><select class="dg-input" value={w.time} onChange={(e) => when({ time: e.currentTarget.value })}>{(TIMES.includes(w.time) ? TIMES : [w.time, ...TIMES].sort()).map((x) => <option value={x}>{x}</option>)}</select></label></div>}
      {d.quiet ? null : d.can.partnerOnly ? <p class="q">Each report covers the whole campaign so far.</p> : <label class="dg-field"><span class="dg-label">Dates in each report</span><select class="dg-input" value={String(plan.last)} onChange={(e) => take({ ...plan, last: Number(e.currentTarget.value) })}>{d.ownDates && <option value="-1">{cap(datesText(d.ownDates))}</option>}{COVERS.map(([n, t]) => <option value={String(n)}>{t}</option>)}</select><span class="dg-hint">{covers(w, plan.last)}{plan.last > 0 && d.lastDay && ` With today's data that is ${datesText(lastly(plan.last, d.lastDay)!)}.`}{plan.partner && plan.last > 0 && " Partners always get the whole campaign so far: their figures have no days."}</span></label>}
      {!once && <label class="dg-field"><span class="dg-label">Send until</span><select class="dg-input" value={w.endsOn} onChange={(e) => when({ endsOn: e.currentTarget.value })}>{days.map((x) => <option value={x}>{longDay(x)}</option>)}</select><span class="dg-hint">{cap(d.timezone.split("/")[1] ?? d.timezone)} time.{made && ` ${made.name} is made up, so that schedules have days to run on.`}</span></label>}
      {note && !(once && w.date) && <p class="note" role="status">{note}</p>}</fieldset>
    : <fieldset class="su-when"><legend class="vh">Channel</legend><h3 class="dg-h3" ref={h} tabIndex={-1}>How it is sent</h3><Channels d={d} plan={plan} take={take} saved={saved} open={setMessage} />
        {d.quiet ? <p class="q">There is no test to yourself: it would show figures.</p> : <div><button type="button" class="dg-btn dg-btn-small l" disabled={!!busy} onClick={test}>{busy === "test" ? "Sending" : "Send Me a Test"}</button><p class="q">Goes to you only, in the test inbox.</p></div>}</fieldset>}
    <div class="dg-row nextback">{step > 0 && <button type="button" class="dg-btn dg-btn-small" onClick={() => go(step - 1)}>Back</button>}<button type="button" class="dg-btn dg-btn-small dg-push" onClick={() => (step < 2 ? go(step + 1) : check())}>{step < 2 ? `Next: ${STEPS[step + 1]}` : "Next: Validate"}</button></div>
    {message && saved && <Message c={message} id={saved.id} onClose={() => setMessage(null)} />}
  </>;
}
/** Search first, as people think of a role or a name; what is chosen stands below. */
function Recipients({ d, plan, take, once }: { d: Setup; plan: Plan; take: (p: Plan) => void; once: boolean }) {
  const [q, setQ] = useState(""), [all, setAll] = useState(false), add = (k: string) => { take({ ...plan, to: [...plan.to, k] }); setQ(""); }, drop = (k: string) => take({ ...plan, to: plan.to.filter((x) => x !== k) }), has = (t: string) => q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.toLowerCase().includes(w));
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`, roles = d.groups.filter((g) => !plan.to.includes(g.key) && has(g.label)), names = d.names.filter((x) => !plan.to.includes(x.key) && x.key !== d.me.id && has(x.label)), me = !d.quiet && !plan.to.includes(d.me.id) && has(`you ${d.me.label}`), partners = d.can.others && !plan.partner && has("partners"), shown = q || all ? names : [];
  const Add = ({ label, note, on }: { label: string; note?: string; on: () => void }) => <li><button type="button" onClick={on}><span>{label}{note && <small>{note}</small>}</span><b aria-hidden="true">+</b><span class="vh">Add</span></button></li>;
  const chosenRoles = plan.to.filter((k) => k.startsWith("role:")), chosen = plan.to.filter((k) => !k.startsWith("role:")), Row = ({ label, note, off }: { label: string; note?: string; off: () => void }) => <li><span>{label}{note && <small>{note}</small>}</span><button type="button" class="icon" aria-label={`Remove ${label}`} onClick={off}><span class="dg-i" data-i="close" /></button></li>;
  const size = (k: string) => d.groups.find((g) => g.key === k)?.people, none = !plan.to.length && !plan.partner;
  return <><div class="chosen" aria-live="polite">{none ? <p class="q">Nobody yet. Add a role {d.quiet ? "" : "or a person "}below.</p> : <>
      {(chosenRoles.length > 0 || plan.partner) && <><h4>Roles ({chosenRoles.length + (plan.partner ? 1 : 0)})</h4><ul>{chosenRoles.map((k) => <Row label={nameOf(d, k)} note={size(k) == null ? undefined : people(size(k)!)} off={() => drop(k)} />)}{plan.partner && <Row label="Partners" note={once ? "Not sent once: they need a schedule" : "Their own version, only with what is safe to share"} off={() => take({ ...plan, partner: false })} />}</ul></>}
      {chosen.length > 0 && <><h4>People ({chosen.length})</h4><ul>{chosen.map((k) => <Row label={k === d.me.id ? "You" : nameOf(d, k)} note={k === d.me.id ? d.me.label : undefined} off={() => drop(k)} />)}</ul></>}</>}</div>
    <div class="adder"><label class="dg-field"><span class="dg-label">{d.quiet ? "Add roles" : "Add roles or people"}</span><span class="search"><span class="dg-i" data-i="search" /><input class="dg-input" type="search" placeholder="Such as: district" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></span></label>
      <ul class="found">{me && <Add label="You" note={d.me.label} on={() => add(d.me.id)} />}{roles.map((g) => <Add label={g.label} note={g.people === null ? "Role" : `Role, ${people(g.people)}`} on={() => add(g.key)} />)}{partners && d.can.partners && !once && <Add label="Partners" note="Role, their own version" on={() => take({ ...plan, partner: true })} />}{shown.map((x) => <Add label={x.label} on={() => add(x.key)} />)}</ul>
      {q && !me && !roles.length && !partners && !names.length && <p class="q">Nobody matches “{q}”.</p>}
      {!q && d.names.length > 0 && <button type="button" class="dg-link small l" onClick={() => setAll(!all)}>{all ? "Hide the people" : `Show all ${d.names.length} people by name`}</button>}
      {!d.can.others ? d.can.whyOthers && <p class="q">{d.can.whyOthers}.</p> : !d.can.partners && d.can.whyPartners && <p class="q">Partners: {low(d.can.whyPartners)}.</p>}</div></>;
}
function Channels({ d, plan, take, saved, open }: { d: Setup; plan: Plan; take: (p: Plan) => void; saved: Saved | null; open: (c: Channel) => void }) {
  const links = linkOnly(plan, d.me.id), many = (d.sending?.together?.length ?? 0) > 1, pick = (f: string) => take({ ...plan, formats: !many ? [f] : plan.formats.includes(f) ? (plan.formats.length > 1 ? plan.formats.filter((x) => x !== f) : plan.formats) : FORMATS.email!.map(([k]) => k).filter((k) => k === f || plan.formats.includes(k)) });
  return <>{["email", "whatsapp", "sms"].map((k) => d.channels.find((c) => c.key === k)).filter((c) => !!c).map((c) => { const on = c!.connected; return <div class={`way${on ? "" : " su-off"}`} role="group" aria-label={c!.label}>
      <p><b>{c!.label}</b>{!on && <span class="dg-tag">Preview only</span>}<small>{on ? `Goes to the test inbox. ${links ? LINK_NOW : many ? "Pick one format or more:" : "Send it as:"}` : `Not connected, so nothing is sent. It could carry: ${low(list(FORMATS[c!.key]!.filter(([f]) => c!.formats.includes(f)).map(([, t], i) => (i ? low(t) : t))))}.`}</small></p>
      {on && !links && FORMATS[c!.key]!.filter(([f]) => c!.formats.includes(f) && d.can.files[f] !== false && (!many || d.sending!.together!.includes(f))).map(([f, t, n]) => <label class="ck"><input type={many ? "checkbox" : "radio"} name={`as-${c!.key}`} checked={plan.formats.includes(f)} onChange={() => pick(f)} /><span>{t}{n && <small>{n}</small>}</span></label>)}
      {on && !links && many && plan.formats.length > 1 && <p class="note">{plan.formats.length} formats. They go together in one email.</p>}
      {!on && (saved ? <button type="button" class="dg-link small" onClick={() => open(c!)}>See the message</button> : <small>You can see the message once this report is saved.</small>)}</div>; })}<a class="dg-link" href="#/integrations">Open Integrations</a></>;
}
/** What is in the report now, as a template of the person's own. The open report stays as it is. */
function SaveAs({ d, spec, onClose }: { d: Setup; spec: Spec; onClose: () => void }) {
  const [title, setTitle] = useState(`${d.type.title || spec.title}, my version`.slice(0, 80)), [question, setQuestion] = useState((d.type.answers || spec.subtitle || "").slice(0, 160)), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [made, setMade] = useState("");
  const make = async (e: Event) => { e.preventDefault(); if (busy) return; if (!title.trim() || !question.trim()) return setErr("Give it a name and the question it answers."); setBusy(true); setErr(""); try { setMade((await post<{ id: string }>("type", { title, question, spec })).id); } catch (x) { setErr((x as Error).message); } setBusy(false); };
  return <Dialog title="Save as template" onClose={onClose}>{made ? <><p role="status">“{title}” is saved. Only you can see it.</p><a class="dg-btn l" href={`#/setup/${made}`}>Open the Template</a></> : <form class="dlg" onSubmit={make}>
    <p class="q">A template keeps the sections, not who gets the report or when. It works for any campaign and dates.</p>
    <label class="dg-field"><span class="dg-label">Name</span><input class="dg-input" maxLength={80} value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
    <label class="dg-field"><span class="dg-label">The question it answers</span><input class="dg-input" maxLength={160} value={question} onInput={(e) => setQuestion(e.currentTarget.value)} /></label>
    {err && <p class="bad" role="alert">{err}</p>}<button class="dg-btn dg-btn-primary l" disabled={busy}>{busy ? "Saving" : "Save Template"}</button></form>}</Dialog>;
}
const ReadOnly = ({ sends }: { sends: Send[] }) => <><h2 class="dg-h3">Who gets it, and when</h2>{sends.some((s) => s.active) ? sends.filter((s) => s.active).map((s) => <p>{howOften(s)}, to {list(s.toWords.map(low))}</p>) : <p class="q">You have not been given a schedule for this report.</p>}</>;
