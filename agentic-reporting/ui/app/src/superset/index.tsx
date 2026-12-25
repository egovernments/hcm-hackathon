/* The screens for reports that start in a Superset dashboard. Loaded by ../supersetParts.tsx, and only when such a report is open.
   The logic without a screen is in draft.ts. */
import { at } from "../base.ts";
import { freshMine, mine, saveMine } from "../mine.ts";
import "./superset.css";
import { useContext, useEffect, useMemo, useState } from "react";
import { credentials, people, person, switchTo } from "../access.ts";
import { Bars, Kpi, Line, Table, type Focus } from "../Blocks";
import { signal } from "@preact/signals";
import { listed } from "../boards.ts";
import { bridge, toast } from "../guide/store.ts";
import { fmt, PackCtx, uid, stamp } from "../lib";
import { openReport, type OpenReport } from "../openReport";
import { Dialog } from "../Popover";
import type { Col, Data, Measure, Dimension, Query, Section, Spec } from "../types";
import { draftOf, fromModel, mayRead, update, webLink, type Change, type Given, type Merged, type Part, newsSince } from "./draft.ts";

/* ---------- asking our server ---------- */
async function get(path: string, body?: unknown) {
  let r: Response;
  try { r = await fetch("/from-superset/" + path + (path.includes("?") ? "&" : "?") + "role=" + person.value.role, { method: body ? "POST" : "GET", headers: { ...credentials(), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw new Error("The link to Superset isn't running just now. Nothing is lost: try again in a moment."); }
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw Object.assign(new Error(j?.error ?? "That did not work. Try again in a moment."), { code: j?.code ?? "", goTo: j?.goTo });
  return j;
}
/** #/reports?draft=<id> was opened. */
export async function openDraft(id: string): Promise<Spec> {
  const m = await get("draft/" + encodeURIComponent(id)), next = fromModel(m, person.value.id);
  // Superset's sign-in is better proof than the menu of made-up people, so the app follows it.
  const them = people.value.find((p) => p.id === String(m.draft?.person ?? "").split(".").slice(1).join("."));
  if (them && them.id !== person.value.id) { switchTo(them.id); toast(`Now shown as ${them.label || them.id}, who made this from Superset`); }
  const w = m.draft?.updates ? await taken(m.draft.updates) : null;
  if (!w) return next;
  const done = (now: Spec) => { const x = update(now, next, uid); arrived.value = { key: draftOf(x.spec)!.key, before: now, ...x }; return x.spec; };
  if (!w.savedId) return done(w.spec);
  // An update of a saved report belongs in that report, as one step for Undo. So it is opened, changed, and nothing new is started.
  openReport.value = null; bridge.open(w.savedId);
  const here = () => openReport.value as OpenReport | null;
  for (let i = 0; i < 150 && here()?.savedId !== w.savedId; i++) await new Promise((r) => setTimeout(r, 200));
  const r = here(); if (r?.savedId !== w.savedId) return done(w.spec);
  const made = done(w.spec); r.change((now) => ({ ...made, id: now.id }));
  return new Promise(() => {});
}

/* ---------- an update goes by way of Superset, which alone knows the person's sign-in there ---------- */
type Waiting = { savedId: string | null; spec: Spec; who: string; at: number };
const kept = mine<Record<string, Waiting>>("ss.waiting", {}), arrived = signal<(Merged & { key: string; before: Spec }) | null>(null);
const waiting = async (): Promise<Record<string, Waiting>> => Object.fromEntries(Object.entries<Waiting>(await freshMine(kept)).filter(([, x]) => Date.now() - x.at < 36e5));
async function taken(id: string): Promise<Waiting | null> { const { [id]: w, ...rest } = await waiting(); await saveMine(kept, rest, true); return w && w.who === person.value.id && draftOf(w.spec) ? w : null; }

/* ---------- the line above the page ---------- */
const HIDDEN = "ss.hidden";
const hiddenLines = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? "[]"); } catch { return []; } };
export const when = stamp;
const names = (l: string[]) => l.map((x) => `“${x}”`).join(", ");

export function DraftLine({ spec, first }: { spec: Spec; /** What has to be saved before the browser goes to Superset for the update: only the report itself waits here meanwhile. */ first?: string }) {
  const d = draftOf(spec), [gone, setGone] = useState(hiddenLines), [list, setList] = useState(false), [news, setNews] = useState<"" | "yes" | "busy" | "later" | "gone">(""), [err, setErr] = useState("");
  const done = arrived.value?.key === d?.key ? arrived.value : null;
  const who = person.value.id, dash = d?.dashboard ?? "", since = newsSince(d);
  // Has the dashboard moved on? Asked when the report opens and when the person comes back to this window.
  useEffect(() => {
    if (!dash || !since) return; let on = true, last = 0; setNews("");
    const look = () => { if (document.hidden || Date.now() - last < 15000) return; last = Date.now(); listed.then(() => get(`changed/${encodeURIComponent(dash)}?since=${encodeURIComponent(since)}`)).then((x) => { if (on) setNews((n) => (n === "busy" ? n : x.gone ? "gone" : x.changed ? n || "yes" : "")); }).catch(() => {}); };
    look(); addEventListener("focus", look); document.addEventListener("visibilitychange", look);
    return () => { on = false; removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [dash, since, who]);
  if (!d) return null;
  const hide = () => { const l = [...hiddenLines().filter((x) => x !== d.key), d.key].slice(-200); try { localStorage.setItem(HIDDEN, JSON.stringify(l)); } catch {} setGone(l); };
  const redo = async () => {
    if (first) { setErr(first); return; }
    setNews("busy"); setErr("");
    try {
      const r = openReport.value, id = uid() + uid(); if (!r) throw new Error("The report is still opening. Try again in a moment.");
      const { goTo } = await get("again/" + encodeURIComponent(d.dashboard), { state: d.state, for: id });
      if (!webLink(goTo)) throw new Error("Superset's answer could not be read, so nothing was changed.");
      // The report as it stands, unsaved words and all, waits here until the browser is back.
      try { await saveMine(kept, { ...await waiting(), [id]: { savedId: r.savedId, spec: openReport.value!.spec, who: person.value.id, at: Date.now() } }, true); } catch { throw new Error("We could not keep your report meanwhile, so nothing was changed. Save it, then try again."); }
      location.assign(at(goTo));
    } catch (e: any) { setErr(e.message); setNews("yes"); }
  };
  const shut = gone.includes(d.key) && news !== "gone", ask = news === "yes" || news === "busy";
  if (shut && !ask && !done && !list) return null;
  return <div className="ss-lines">
    {!shut && <div className="ss-line"><p>From the Superset dashboard {d.url ? <a className="link" href={d.url} target="_blank" rel="noreferrer">{d.title}</a> : <b>{d.title}</b>}{news === "gone" && ". It is no longer in Superset."}</p><button className="link" onClick={() => setList(true)}>See what changed</button><button className="link ss-end" onClick={hide}>Hide</button></div>}
    {ask && d.by !== who && <div className="ss-line" role="status"><p>The dashboard has changed since this report was made. The person who made it can update it.</p></div>}
    {ask && d.by === who && <div className="ss-line ss-news" role="status"><p><b>The dashboard has changed. Update the report?</b> Your own words stay.{err && <span className="ss-err"> {err}</span>}</p><button className="btn small primary" disabled={news === "busy"} onClick={redo}>{news === "busy" ? "Updating…" : "Update"}</button><button className="btn small quiet" onClick={() => { setNews("later"); setErr(""); }}>Not now</button></div>}
    {done && <div className="ss-line" role="status"><p><b>Updated from the dashboard.</b> {[done.added.length && `Added ${names(done.added)}.`, done.removed.length && `Took out ${names(done.removed)}, no longer on the dashboard.`, done.gone.length && `Kept ${names(done.gone)} because you had changed it, though it is no longer on the dashboard.`, done.mine.length && `Your words stayed in ${names(done.mine)}. Check they still fit the new figures.`].filter(Boolean).join(" ")}</p><button className="link" onClick={() => { const r = openReport.value; r?.change((now) => ({ ...done.before, id: now.id })); arrived.value = null; }}>Undo</button><button className="link ss-end" onClick={() => { arrived.value = null; }}>Hide</button></div>}
    {list && <WhatChanged spec={spec} onClose={() => setList(false)} />}
  </div>;
}

function WhatChanged({ spec, onClose }: { spec: Spec; onClose: () => void }) {
  const d = draftOf(spec); if (!d) return null;
  const group = (title: string, plain: string, l: Change[]) => <section className="ss-group"><h3>{title} <span>{l.length}</span></h3><p className="hint">{l.length ? plain : "Nothing."}</p>{l.length > 0 && <ul>{l.map((x, i) => <li key={i}>{x.part && <b>{x.part}</b>}<span>{x.words}</span></li>)}</ul>}</section>;
  return <Dialog title="From the dashboard to this report" size="mid" onClose={onClose} foot={d.url ? <a className="btn" href={d.url} target="_blank" rel="noreferrer">Open in Superset</a> : undefined}>
    <div className="ss-what"><p>{d.title}{d.readAt && `, read ${when(d.readAt)}`}.</p>
      {group("Left out", "These are only on the dashboard.", d.changes.lost)}{group("Changed", "These look or count a little differently here.", d.changes.changed)}{group("Kept", "These came across as they are.", d.changes.kept)}</div>
  </Dialog>;
}

/* ---------- parts that brought their own figures ---------- */
const readable = (s: Section) => { const g = s.data as Given | undefined; return !g?.withheld && mayRead(person.value, g?.readBy, (id) => people.value.find((p) => p.id === id)?.code); };
const sourceName = (s: Section) => (s.source?.system === "superset" || !s.source?.system ? "Superset" : s.source.system);
const FORMATS: Record<string, string> = { percent: "percent" };

/** The same figures in the app's own shapes, so its own drawings show them. Keys are swapped for neutral ones: a borrowed measure must
    not pick up our status limits or data-quality marks because its name looks like one of ours. */
function dress(g: Given, show: string) {
  const order = [...g.columns.keys()].sort((a, b) => +(g.columns[a].kind === "measure") - +(g.columns[b].kind === "measure")), keys = order.map((_, i) => `ss${i}`);
  const measures = new Map<string, Measure>(), dimensions = new Map<string, Dimension>(), dims: string[] = [], ms: string[] = []; let time = -1;
  const columns: Col[] = order.map((from, i) => {
    const c = g.columns[from], key = keys[i], label = g.measures?.[c.key]?.label || c.label || c.key;
    if (c.kind === "measure") { ms.push(key); measures.set(key, { key, label, entity: "", format: FORMATS[c.format ?? ""] ?? "number", nature: g.measures?.[c.key]?.adds ?? "unknown" }); return { key, role: "measure", label }; }
    dims.push(key); dimensions.set(key, { key, label, entity: "", type: c.kind === "time" ? "time" : "string" });
    if (c.kind === "time" && time < 0) time = i;
    return { key, role: c.kind === "time" ? "time" : "dim", label };
  });
  const rows = g.rows.map((r) => order.map((i) => { const v = r[i]; return typeof v === "boolean" ? (v ? "Yes" : "No") : v ?? null; }));
  const grain = g.columns[order[time]]?.grain ?? "day", fine = /hour|minute|second/.test(grain);
  let draw = "table", query: Query = { kind: "rows", columns: keys, limit: Infinity };
  if (show === "kpi" && ms.length && !dims.length && rows.length === 1) { draw = "kpi"; query = { kind: "value", measure: ms[0], measures: ms.slice(1) }; }
  else if (show === "line" && time === 0 && !fine && (dims.length === 1 || (dims.length === 2 && ms.length === 1))) { draw = "line"; query = { kind: "series", measure: ms[0], measures: ms.slice(1), grain, ...(dims[1] ? { by: dims[1] } : {}) }; }
  else if (show === "bar" && ms.length === 1 && time < 0 && (dims.length === 1 || dims.length === 2)) { draw = "bar"; query = { kind: "breakdown", dimension: dims[0], measure: ms[0], limit: Infinity, ...(dims[1] ? { by: dims[1] } : {}) }; }
  if (draw === "table") for (const c of columns) if (c.role === "time") c.role = "dim"; // keeps its own heading
  return { draw, query, measures, dimensions, data: { ok: true, readAt: g.asOf ?? "", now: g.asOf ?? "", columns, rows } as Data, back: new Map(order.map((from, i) => [keys[i], g.columns[from].key])) };
}

type SuppliedProps = { section: Section; spec?: Spec; onFocus?: (f: Focus) => void; live?: boolean; splits?: number[]; breaks?: { after: number; h: number }[] };
/** Draws a part from the data it came with. */
export function Supplied({ section: s, spec, onFocus, live, splits, breaks }: SuppliedProps) {
  const pack = useContext(PackCtx), g = s.data as Given, d = useMemo(() => dress(g, s.show), [g, s.show]);
  const mine = useMemo(() => pack && { ...pack, measures: new Map([...pack.measures, ...d.measures]), dimensions: new Map([...pack.dimensions, ...d.dimensions]) }, [pack, d]);
  if (!readable(s)) return <div className="empty"><strong>These figures are not open to you.</strong> {(s as Part).hiddenForYou || `They were read from ${sourceName(s)} for another area or role.`}</div>;
  if ((spec ?? openReport.value?.spec)?.audience === "partner") return <div className="empty"><strong>Left out of the partner version.</strong> Figures from {sourceName(s)} can’t be checked for small counts.</div>;
  const from = <p className="cut ss-from">From {sourceName(s)}{g.asOf && `, read ${when(g.asOf)}`}. {d.draw === "kpi" ? "" : "Not from this tool’s own data. "}{(s as Part).why ? `${(s as Part).why!.replace(/\.$/, "")}. ` : ""}{g.cut ? `Only the first ${g.rows.length} rows came across.` : ""}</p>;
  if (!g.rows.length) return <><div className="empty"><strong>Nothing recorded for these choices.</strong> {sourceName(s)} had no rows to give.</div>{from}</>;
  const focus = (f: Focus) => { if (onFocus) onFocus({ ...f, measure: d.back.get(f.measure ?? "") ?? f.measure }); else openReport.value?.select(s.id); };
  const shown = { ...s, show: d.draw as Section["show"], query: d.query, data: undefined }, page = spec ?? openReport.value?.spec ?? ({ audience: "internal", filters: [], sections: [] } as unknown as Spec);
  // Superset's figures don't follow the area, campaign or dates chosen here, so say so once those are not the dashboard's own.
  const its = draftOf(page)?.head.filters, loose = its && JSON.stringify(openReport.value?.spec.filters ?? page.filters) !== JSON.stringify(its) && <p className="sec-note warn">The choices made here for the whole report don’t change these figures. Change them on the dashboard, then update.</p>;
  const p = { section: shown, spec: page, data: { result: d.data, query: d.query, notNarrowed: [], loading: false }, onFocus: focus, live: live ?? false, splits, breaks };
  return <PackCtx.Provider value={mine}>{d.draw === "kpi" ? <Kpi {...p} /> : d.draw === "line" ? <Line {...p} /> : d.draw === "bar" ? <Bars {...p} /> : <Table {...p} />}{from}{loose}</PackCtx.Provider>;
}

/** "How is this counted?" for such a part: the source's own definition, never ours. */
export function SuppliedCounted({ section: s, focus }: { section: Section; focus?: Focus }) {
  const g = s.data as Given, keys = g.columns.filter((c) => c.kind === "measure").map((c) => c.key), [at, setAt] = useState(focus?.measure && keys.includes(focus.measure) ? focus.measure : keys[0]);
  useEffect(() => { if (focus?.measure && keys.includes(focus.measure)) setAt(focus.measure); }, [focus?.measure]);
  if (!readable(s)) return <p className="hint">These figures are not open to you, so neither is how they were counted.</p>;
  const m = g.measures?.[at], c = g.columns.find((x) => x.key === at), src = sourceName(s), url = webLink(s.source?.url), one = g.rows.length === 1 ? g.rows[0][g.columns.findIndex((x) => x.key === at)] : undefined;
  if (!at) return <p className="hint">This part is a list from {src}, not a calculation.</p>;
  return <div className="counted">
    {keys.length > 1 && <div className="tabs-mini">{keys.map((k) => <button key={k} className="chip" aria-pressed={k === at} onClick={() => setAt(k)}>{g.measures?.[k]?.label ?? k}</button>)}</div>}
    <h3>{m?.label ?? c?.label ?? at}</h3>
    {one !== undefined && <p className="counted-v"><b>{fmt(one, { format: FORMATS[c?.format ?? ""] ?? "number" } as Measure)}</b></p>}
    <p className="ss-whose">{src} worked this out. It is not one of this tool’s own measures, so don’t set it beside them without checking.</p>
    {m?.plain && <p>{m.plain}</p>}
    <h4>{src}’s own definition</h4>
    {m?.sql ? <pre className="ss-sql"><code>{m.sql}</code></pre> : <p>{m?.words ?? "None came with it."}</p>}
    {m?.warning && <p className="hint warn">{m.warning}</p>}
    <h4>What was counted</h4>
    <ul className="facts">{m?.dataset && <li>Data: {m.dataset}</li>}{g.limits?.map((l) => <li key={l}>Dashboard filter {l}</li>)}{g.asOf && <li>Read {when(g.asOf)}</li>}{m?.certified && <li>Certified in {src} by {m.certified}</li>}{g.cut && <li>Only the first {g.rows.length} rows came across</li>}</ul>
    {url && <p><a className="link" href={url} target="_blank" rel="noreferrer">Open this chart in {src}</a></p>}
  </div>;
}

/* ---------- the Share window ---------- */
export function ShareExtra({ spec }: { spec: Spec; savedId: string | null }) {
  const d = draftOf(spec), [list, setList] = useState(false); if (!d?.url) return null;
  return <div className="ss-share"><a className="btn" href={d.url} target="_blank" rel="noreferrer">Open in Superset</a><p className="hint">The dashboard this report came from. <button className="link" onClick={() => setList(true)}>See what changed</button></p>{list && <WhatChanged spec={spec} onClose={() => setList(false)} />}</div>;
}

/* ---------- files ---------- */
/** For a report with figures from Superset: the bridge makes the file from its own copy of them and checks each one. Null: use the usual way. */
export async function suppliedFile(spec: Spec, format: string): Promise<Response | null> {
  const d = draftOf(spec); if (!d?.id || spec.audience === "partner" || !spec.sections.some((s) => s.data) || !["pdf", "docx", "xlsx", "pptx", "csv"].includes(format)) return null;
  const sections = (spec.sections as Part[]).map((s) => ({ ...s, id: s.origin ?? s.id }));
  const r = await fetch(`/from-superset/file/${encodeURIComponent(d.id)}`, { method: "POST", headers: { ...credentials(), "content-type": "application/json" }, body: JSON.stringify({ format, spec: { ...spec, draft: undefined, sections } }) });
  // Not this person's draft, or too old: the usual way still works, from the saved report and within their own limits.
  if ([401, 403, 404, 410].includes(r.status)) return null;
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "The file could not be made.");
  return r;
}
