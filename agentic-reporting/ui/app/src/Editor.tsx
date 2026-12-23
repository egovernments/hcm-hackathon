import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Focus } from "./Blocks";
import { makeBlock, PALETTE, putBack, type Kind } from "./change";
import { ClaimGate, ClaimsCtx, useClaimCheck } from "./claims/ClaimsUi";
import { Borrow, exportFile, SaveDialog, Versions } from "./Dialogs";
import { SendDialog } from "./Send";
import { Icon } from "./icons";
import { ChangePanel, CountedPanel, ReportPanel } from "./Inspector";
import { clone, forAudience, mLabel, uid, usePack } from "./lib";
import { GEO, Page } from "./Page";
import { Pop } from "./Popover";
import { anyoneToSend, may, mayAny, readerUrl } from "./access";
import * as g from "./guide/store.ts";
import { saveMine, where } from "./mine.ts";
import { openReport } from "./openReport";
import { DraftLine, SuppliedCounted } from "./supersetParts";
import { DatesBar } from "./Dates";
import { forPartners as wholeFor, inDates, setDates } from "./dates";
import { save, share, useApp, useHistory, useScoped, type Saved } from "./store";
import { suggest } from "./suggest";
import type { Section, Spec } from "./types";

export function Editor({ start, savedStart, fresh, send, onHome, onDraft, onKeep }: { start: Spec; savedStart: Saved | null; fresh: boolean; /** Open with the Send window showing. Nothing is sent by it. */ send?: boolean; onHome: () => void; onDraft: (s: Spec | null) => void; /** The page as it is now, for coming back to it. */ onKeep: (s: Spec, saved: Saved | null) => void }) {
  const pack = usePack(), app = useApp(), h = useHistory(start), spec = h.spec;
  const [sel, setSel] = useState<string | null>(null), [tab, setTab] = useState<"change" | "counted">("change"), [focus, setFocus] = useState<Focus>({});
  const [rail, setRail] = useState<"add" | "ideas">("add"), [open, setOpen] = useState<"" | "rail" | "panel">("");
  const [dlg, setDlg] = useState<"" | "borrow" | "save" | "template" | "share" | "schedule" | "versions">(send ? "share" : ""), [saved, setSaved] = useState(savedStart), [clean, setClean] = useState<Spec | null>(savedStart && start === savedStart.spec ? start : null);
  const [menu, setMenu] = useState<HTMLElement | null>(null), [more, setMore] = useState<HTMLElement | null>(null), [busy, setBusy] = useState(""), [pages, setPages] = useState(1), [dropping, setDropping] = useState(false), [printing, setPrinting] = useState(false);
  const scoped = useScoped(app, spec), desk = useRef<HTMLDivElement>(null), [fit, setFit] = useState(1), [zoom, setZoom] = useState<number | null>(null);
  const cur = spec.sections.find((s) => s.id === sel) ?? null, dirty = clean !== spec, partnerRole = app.role === "partner";
  const [wide, setWide] = useState(0), phone = !printing && wide > 0 && wide < 620 ? wide : 0;
  const geo = GEO[spec.orientation ?? "portrait"], scale = printing || phone ? 1 : zoom ?? fit;
  const say = app.toast, mine = saved?.right !== "view", [reach, setReach] = useState(false), seen = useRef(false), maySend = mayAny("share") && reach; // someone else's report: saving makes a copy

  // What was just saved is no draft. What was typed while it was being saved still is.
  const latest = useRef(spec), justSaved = useRef<string | null>(null); latest.current = spec;
  useEffect(() => { const done = justSaved.current; justSaved.current = null; if (done !== null && done === JSON.stringify(spec)) { setClean(spec); return; } if (dirty && (h.canUndo || !fresh)) onDraft(spec); }, [spec]);
  const kept = (s: Saved, given: Spec, p: Partial<Spec>) => { const same = latest.current === given; justSaved.current = same ? JSON.stringify({ ...given, ...p }) : null; h.amend(p); setSaved(s); setClean(same ? null : s.spec); if (same) onDraft(null); };
  useEffect(() => { onKeep(spec, saved); }, [spec, saved]);
  useEffect(() => { if (partnerRole && spec.audience !== "partner") h.change((s) => wholeFor(pack, { ...s, audience: "partner" })); }, [partnerRole]);
  useEffect(() => { const el = desk.current!; const o = new ResizeObserver(() => { setWide(el.clientWidth - 16); setFit(Math.max(.35, Math.min(1.2, (el.clientWidth - 56) / geo.w))); }); o.observe(el); return () => o.disconnect(); }, [geo.w]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName), mod = e.ctrlKey || e.metaKey;
      if (document.querySelector("dialog[open]")) return;
      if (mod && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.shiftKey ? h.redo() : h.undo(); }
      if (mod && e.key.toLowerCase() === "y" && !typing) { e.preventDefault(); h.redo(); }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); setDlg("save"); }
      if (e.key === "Escape" && !document.querySelector(".pop")) { setSel(null); setOpen(""); }
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [h]);

  // Tools show only for what was picked. The page makes room for them, and the picked part stays where the person clicked it.
  const anchor = useRef<{ id: string; top: number } | null>(null), hold = (id: string | null) => { const e = id && document.querySelector(`[data-sec="${id}"]`); anchor.current = e ? { id: id!, top: e.getBoundingClientRect().top } : null; setTimeout(() => { anchor.current = null; }, 600);
    // On a phone the tools come up from below: the picked part moves above them.
    if (e && matchMedia("(max-width: 1000px)").matches) setTimeout(() => { const d = desk.current, r = e.isConnected && e.getBoundingClientRect(); if (d && r) d.scrollTop += r.top - d.getBoundingClientRect().top - 12; }, 260); };
  useLayoutEffect(() => { const a = anchor.current, e = a && document.querySelector(`[data-sec="${a.id}"]`); if (a && e && desk.current) desk.current.scrollTop += e.getBoundingClientRect().top - a.top; }, [scale]);
  const closeTools = () => { hold(sel); setOpen(""); if (matchMedia("(min-width: 1240px)").matches) setSel(null); };
  useEffect(() => { let on = true; setReach(false); if (!app.share) setReach(true); else anyoneToSend(() => share(app.role, "/people?for=send&audience=internal")).then((v) => on && setReach(v)); return () => { on = false; }; }, [app.share, app.role, app.me?.id]);
  const select = useCallback((id: string | null, f?: Focus) => { hold(id); setSel(id); setFocus(f ?? {}); setTab(f ? "counted" : "change"); if (id) setOpen("panel"); }, []);
  const onSpec = (p: Partial<Spec> | ((s: Spec) => Spec), key?: string) => h.change(typeof p === "function" ? p : (s) => ({ ...s, ...p }), key);
  const claims = useClaimCheck(spec, scoped?.spec, !!scoped && !!scoped.pending, (id, m) => { select(id, m ? { measure: m.split("|")[0] } : undefined); document.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "center" }); });
  const [gate, setGate] = useState<{ what: string; go: () => void } | null>(null), fixWords = () => { setGate(null); setDlg(""); const id = [...claims.by].find(([, c]) => c.issues.length)?.[0]; if (id) { select(id); document.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "center" }); } };
  const guard = async (what: string, go: () => void) => { setMenu(null); if (await claims.settled()) setGate({ what, go }); else go(); };
  const setSec = (s: Section, key?: string) => h.change((x) => inDates(pack, { ...x, sections: x.sections.map((o) => o.id === s.id ? s : o) }), key);
  const insert = (s: Section, before?: string | null) => {
    const id = s.id || uid(); h.change((x) => { const l = [...x.sections]; const at = before === undefined ? (sel ? l.findIndex((o) => o.id === sel) + 1 : l.length) : before === null ? l.length : l.findIndex((o) => o.id === before); l.splice(at < 0 ? l.length : at, 0, { ...s, id }); return inDates(pack, { ...x, sections: l }); });
    setSel(id); setTab("change"); setFocus({}); setTimeout(() => document.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), 120);
  };
  const add = async (k: Kind, before?: string | null) => { insert({ ...(await makeBlock(pack, k)), id: uid() }, before); setOpen(""); };
  const move = (id: string, d: -1 | 1) => { h.change((x) => { const l = [...x.sections], i = l.findIndex((s) => s.id === id), j = i + d; if (j < 0 || j >= l.length) return x; [l[i], l[j]] = [l[j], l[i]]; return { ...x, sections: l }; }); setTimeout(() => { const g = document.querySelector<HTMLElement>(`[data-sec="${id}"] .grip`); g?.focus(); g?.scrollIntoView({ block: "nearest" }); }, 60); };
  const moveBefore = (id: string, before: string | null) => h.change((x) => { if (id === before) return x; const it = x.sections.find((s) => s.id === id)!, l = x.sections.filter((s) => s.id !== id); l.splice(before === null ? l.length : l.findIndex((s) => s.id === before), 0, it); return l.every((s, i) => s === x.sections[i]) ? x : { ...x, sections: l }; });

  /* Drag, for parts on the page and blocks from the palette alike: a line shows where it will land. */
  const line = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent, label: string, drop: (before: string | null) => void, self?: string) => {
    if (e.button) return; const x0 = e.clientX, y0 = e.clientY; let on = false, before: string | null = null, valid = false, py = y0, px = x0, raf = 0;
    const tag = document.createElement("div"); tag.className = "drag-tag"; tag.textContent = label;
    const aim = () => {
      const secs = [...desk.current!.querySelectorAll<HTMLElement>("[data-sec]")].filter((s) => s.dataset.sec !== self), box = desk.current!.querySelector(".paper")!.getBoundingClientRect(), L = line.current!;
      valid = px > box.left - 60 && px < box.right + 60; L.hidden = !valid; if (!valid) return;
      before = null; let hit: DOMRect | null = null, side = false;
      for (const s of secs) { const r = s.getBoundingClientRect(), inline = s.parentElement!.querySelectorAll("[data-sec]").length > 1; if (py < r.top || (py <= r.bottom && (inline ? px < r.left + r.width / 2 : py < r.top + r.height / 2))) { before = s.dataset.sec!; hit = r; side = inline && py >= r.top; break; } }
      if (!hit) { const last = secs.at(-1)?.getBoundingClientRect(); hit = last ? new DOMRect(last.left, last.bottom, last.width, 0) : new DOMRect(box.left + 40, box.top + 180, box.width - 80, 0); }
      Object.assign(L.style, side ? { left: hit.left - 8 + "px", top: hit.top + "px", width: "4px", height: hit.height + "px" } : { left: hit.left + "px", top: hit.top - 6 + "px", width: hit.width + "px", height: "4px" });
    };
    const tick = () => { const b = desk.current!.getBoundingClientRect(); const v = py < b.top + 60 ? -12 : py > b.bottom - 60 ? 12 : 0; if (v) { desk.current!.scrollBy(0, v); aim(); } raf = requestAnimationFrame(tick); };
    const mv = (m: PointerEvent) => { px = m.clientX; py = m.clientY; if (!on && Math.hypot(px - x0, py - y0) > 5) { on = true; document.body.append(tag); document.body.classList.add("dragging"); raf = requestAnimationFrame(tick); } if (on) { m.preventDefault(); tag.style.transform = `translate(${px + 14}px,${py + 10}px)`; aim(); } };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); cancelAnimationFrame(raf); tag.remove(); document.body.classList.remove("dragging"); if (line.current) line.current.hidden = true; if (on && valid) drop(before); if (on) { const eat = (c: Event) => { c.stopPropagation(); c.preventDefault(); }; addEventListener("click", eat, { capture: true, once: true }); setTimeout(() => removeEventListener("click", eat, true), 0); /* only the click of this drop, never the next one */ } };
    addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  };

  const cut = useMemo(() => forAudience({ ...spec, audience: "partner" }), [spec]);
  // The sharing service knows more limits for partners (small areas, refusals by place), so its list counts too.
  const partsGone = [...cut.droppedSections, ...(spec.audience === "partner" ? scoped?.spec.sections ?? [] : []).filter((s) => s.hidden && s.hidden !== "wait" && !cut.droppedSections.some((d) => d.id === s.id))];
  const colsGone = [...new Set([...cut.droppedCols.values()].flat())];
  const left = [...partsGone.map((s) => s.title), ...colsGone.map((k) => `${mLabel(pack, k)} (a column)`)];
  const before = useRef<{ was: Spec; to: Spec } | null>(null), forPartners = partnerRole || may("share.partner"); // the export service refuses it to everyone else
  const setCopy = (a: Spec["audience"]) => {
    if (a === spec.audience) return;
    const visible = a === "partner" && (colsGone.length || cut.droppedSections.length) && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Back to the internal version: its dates and title come back too, if nothing was changed meanwhile.
    const kept = before.current; before.current = null;
    if (a === "partner") { const to = wholeFor(pack, { ...spec, audience: a }); before.current = { was: spec, to }; h.change(() => to); } else h.change((s) => kept && kept.to === s ? kept.was : { ...s, audience: a });
    if (visible) { setDropping(true); setTimeout(() => setDropping(false), 1100); }
  };
  const doSave = async (title: string, note: string, answers: string, template: boolean) => {
    const out = { ...spec, title, ...(template ? { subtitle: answers } : {}) };
    const s = await save(app, out, note, template ? { template } : { ...(mine ? { id: saved?.id, version: saved?.version, was: saved?.spec.audience } : {}), gone: partsGone.map((x) => x.id) });
    if (!template) { kept(s, spec, { title, id: s.id }); history.replaceState(null, "", "#/report/" + s.id); }
    setDlg(""); say(template ? `Saved as a template: "${title}". Find it under Reports, where you can ask for approval` : s.where === "browser" ? `Saved in ${where.peek() === "account" ? "your account" : "this browser"}` : spec.audience === "partner" && partsGone.length ? "Saved: the partner version, without the parts partners don't get" : `Saved. Version ${s.version}`);
    return s;
  };
  // Lets chat and Superset see the open report and change it, each call being one step for Undo.
  useEffect(() => {
    const view = scoped && !scoped.pending ? scoped.spec : { ...spec, sections: spec.sections.map((s) => (s.query.kind ? { ...s, hidden: s.hidden ?? "wait" } : s)) };
    openReport.value = { spec, view: app.share ? view : spec, savedId: saved?.where === "service" ? saved.id : null, selected: sel, select: (id) => select(id), change: (fn) => h.change((s) => wholeFor(pack, fn(s))), undo: h.undo,
      add: (l, after) => { const made = l.map((s) => ({ ...clone(s), id: uid() }) as Section); h.change((x) => { const i = after ? x.sections.findIndex((s) => s.id === after) : -1, o = [...x.sections]; o.splice(i < 0 ? o.length : i + 1, 0, ...made); return { ...x, sections: o }; }); return made.map((s) => s.id); } };
  }, [spec, scoped, saved, sel, h]);
  useEffect(() => () => { openReport.value = null; }, []);
  useEffect(() => { if (saved && clean === null && justSaved.current === null && saved.spec.title === spec.title && spec.id === saved.id) setClean(spec); }, [spec, saved]);
  // The reading page: the saved report when nothing changed since, else the draft, which that page finds where it is kept. The new tab opens at once, because a browser allows that only right after a tap.
  const asReader = async () => {
    if (saved?.where === "service" && !dirty) { open_(readerUrl(saved.id)); return; }
    const tab = window.open("", "_blank");
    try { await saveMine(g.draft, clone(spec)); } catch (e: any) { tab?.close(); say(where.peek() === "browser" ? "This browser can't keep the draft. Save the report first." : e.message); return; }
    if (tab) { tab.opener = null; tab.location.replace(readerUrl("draft")); } else location.href = readerUrl("draft");
  };
  const open_ = (u: string) => { if (!window.open(u, "_blank")) location.href = u; };
  const ensureSaved = async (titles?: string[]) => { if (mine && saved && !dirty && saved.where === "service") return saved; const s = await save(app, spec, saved ? "Saved before sharing" : "First version", { id: mine && saved?.where === "service" ? saved.id : undefined, version: mine ? saved?.version : undefined, titles, was: saved?.spec.audience, gone: partsGone.map((x) => x.id) }); kept(s, spec, { id: s.id }); return s; };
  const doExport = async (f: string, label: string) => { setMenu(null); setBusy(label); try { const r = await exportFile(app, spec, f); say(`${label} ready: ${r.name}`); } catch (e: any) { say(e.message); } setBusy(""); };
  const print = () => { setMenu(null); setSel(null); setPrinting(true); setTimeout(() => { window.print(); setPrinting(false); }, 350); };
  // Printing from the browser's own menu: the page has to be at its real size before the browser reads it.
  useEffect(() => { const on = () => flushSync(() => setPrinting(true)), off = () => setPrinting(false); addEventListener("beforeprint", on); addEventListener("afterprint", off); return () => { removeEventListener("beforeprint", on); removeEventListener("afterprint", off); }; }, []);
  const sizes = <div className="sizes"><span className="zoom"><button className="icon-btn tiny" aria-label="Smaller" onClick={() => setZoom(Math.max(.4, +(scale - .1).toFixed(2)))}>−</button><button className="link" onClick={() => setZoom(null)} title="Fit to width">{Math.round(scale * 100)}%</button><button className="icon-btn tiny" aria-label="Larger" onClick={() => setZoom(Math.min(1.6, +(scale + .1).toFixed(2)))}>+</button></span><span className="pages">{phone ? "Fitted to this phone. Files are A4." : `${pages} A4 ${pages === 1 ? "page" : "pages"}`}</span></div>;
  const versions = partnerRole || (!forPartners && spec.audience !== "partner") ? null : <div className="copies" role="group" aria-label="Which version"><button aria-pressed={spec.audience === "internal"} disabled={partnerRole} title={partnerRole ? "Partners see the partner version only" : undefined} onClick={() => setCopy("internal")}>Internal version</button><button className="canary" aria-pressed={spec.audience === "partner"} onClick={() => setCopy("partner")}>Partner version</button></div>;
  const ideas = useMemo(() => suggest(pack, spec), [pack, spec]);
  const shownSection = scoped?.spec.sections.find((s) => s.id === sel) ?? cur, shownSpec = scoped ? { ...scoped.spec } : spec;

  return <ClaimsCtx.Provider value={claims}>{spec.orientation === "landscape" && <style>{"@page { size: A4 landscape; }"}</style>}<div className={"editor" + (open ? " open-" + open : "") + (cur ? " has-part" : "") + (printing ? " printing" : "")}>
    <header className="edbar">
      <button className="icon-btn" onClick={onHome} aria-label="All reports" title="All reports"><Icon n="back" /></button>
      <div className="bar-title"><input value={spec.title} aria-label="Report title" onChange={(e) => onSpec({ title: e.target.value }, "title")} onBlur={() => h.change((s) => wholeFor(pack, s))} /><span className="state" role="status">{!mine ? `Shared by ${saved?.by ?? saved?.owner ?? "a colleague"}. Saving makes your own report.` : saved ? dirty ? `Changed since version ${saved.version}` : `Version ${saved.version} saved${saved.where === "browser" ? (where.value === "account" ? " in your account" : " in this browser") : ""}` : h.canUndo ? where.value === "page" ? "Draft on this page only" : `Draft kept in ${where.value === "account" ? "your account" : "this browser"}` : spec.basedOn ? "Click a part to change it, or a number to see how it was counted." : "Not saved yet"}</span></div>
      {(h.canUndo || h.canRedo) && <div className="bar-grp"><button className="icon-btn" disabled={!h.canUndo} onClick={h.undo} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon n="undo" /></button><button className="icon-btn" disabled={!h.canRedo} onClick={h.redo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Icon n="redo" /></button></div>}
      <button className="icon-btn bar-more" aria-label="More" aria-haspopup="dialog" onClick={(e) => setMore(more ? null : e.currentTarget)}><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg></button>
      <div className="bar-grp bar-acts"><button className="btn text wide-only" onClick={(e) => setMenu(menu ? null : e.currentTarget)} aria-haspopup="dialog">{busy ? `Making ${busy}…` : "Download"}<Icon n="chevron" s={15} /></button><button className={maySend ? "btn text save-btn" : "btn primary save-btn"} onClick={() => setDlg("save")}>Save</button>{maySend && <button className="btn primary" onClick={() => setDlg("share")}>Send</button>}</div>
      {menu && <Pop anchor={menu} label="Download" onClose={() => setMenu(null)}><div className="menu">
        {app.formats && app.share ? app.formats.map((f) => <button key={f.key} disabled={!f.ok} onClick={() => guard("download", () => doExport(f.key, f.label))}><b>{f.label}</b><small>{f.ok ? FILE[f.key] ?? "" : f.why ?? "Not available"}</small></button>) : <p className="pop-wait"><b>File downloads are not running at the moment.</b> PDF, Excel, Word and the rest will appear here when they are. You can still print this page.</p>}
        <button onClick={() => guard("print", print)}><b>Print</b><small>From this browser, exactly as shown</small></button></div></Pop>}
      {more && <Pop anchor={more} label="More" onClose={() => setMore(null)}><div className="menu"><button className="narrow-only" onClick={() => { const a = more; setMore(null); setMenu(a); }}><b>{busy ? `Making ${busy}…` : "Download"}</b></button><button onClick={() => { setMore(null); asReader(); }}><b>See it as a reader</b><small>Opens the page a person gets from your message</small></button>{mayAny("schedule") && <button onClick={() => { setMore(null); setDlg("schedule"); }}><b>Repeat every week</b><small>Or each day or month, until a date you pick</small></button>}<button onClick={() => { setMore(null); setDlg("template"); }}><b>Save as a template</b><small>So others can run it for their area</small></button><button disabled={!saved} onClick={() => { setMore(null); setDlg("versions"); }}><b>Earlier versions</b><small>{saved ? `${saved.version} so far` : "Save it first"}</small></button></div></Pop>}
    </header>

    <aside className="rail" aria-label="Parts and ideas">
      <div className="tabs" role="tablist"><button role="tab" aria-selected={rail === "add"} onClick={() => setRail("add")}>Add</button><button role="tab" aria-selected={rail === "ideas"} onClick={() => setRail("ideas")}>Ideas{ideas.length > 0 && <span className="badge">{ideas.length}</span>}</button><button className="icon-btn drawer-x" aria-label="Close" onClick={closeTools}><Icon n="x" /></button></div>
      {rail === "add" ? <div className="rail-in">
        <button className="borrow-btn" onClick={() => setDlg("borrow")}><Icon n="borrow" s={22} /><span><b>Borrow from another report</b><small>Take one part, already filled in</small></span></button>
        <h3>Or add a new part</h3>
        <ul className="palette">{PALETTE.map((p) => <li key={p.kind}><button onPointerDown={(e) => { if (e.pointerType === "mouse") drag(e, p.label, (b) => add(p.kind, b)); }} onClick={() => add(p.kind)}><Icon n={p.icon} s={20} /><span><b>{p.label}</b><small>{p.plain}</small></span></button></li>)}</ul>
        <p className="hint">{cur ? `Goes in after "${cur.title || "the selected part"}".` : "Goes in at the end."} You can also drag it to a place.</p>
      </div> : <div className="rail-in ideas">
        <p className="hint">Suggestions from fixed rules, not AI. Nothing is added until you say so.</p>
        <ul>{ideas.map((i) => <li key={i.id}><p>{i.why}</p><button className="btn small quiet" onClick={() => { const n = spec.sections.findIndex((s) => s.id === i.after); insert({ ...clone(i.section), report: undefined, id: uid() }, i.after ? spec.sections[n + 1]?.id ?? null : null); setOpen(""); }}><Icon n="plus" s={15} />Add "{i.label}"</button></li>)}{!ideas.length && <li><p>{spec.sections.length ? "Nothing to suggest for this page." : "Add a part first. Ideas depend on what is on the page."}</p></li>}</ul>
      </div>}
    </aside>

    <div className="desk" ref={desk} onClick={(e) => { if (e.target === e.currentTarget) { hold(sel); setSel(null); setOpen(""); } }}>
      <div className="desk-bar"><DatesBar spec={spec} onPick={(d) => h.change((x) => setDates(pack, x, d), "dates")}>{versions}<span className="bar-tools"><button className="btn text" aria-expanded={open === "rail"} onClick={() => { hold(sel); setOpen(open === "rail" ? "" : "rail"); }}><Icon n="plus" s={18} />Add a part</button><button className="btn text" aria-expanded={open === "panel" && !cur} onClick={() => { const on = open === "panel" && !cur; setSel(null); setOpen(on ? "" : "panel"); }}><Icon n="sliders" s={18} />Report settings</button></span>{!phone && sizes}</DatesBar></div>
      <div className="stack" style={{ width: phone || geo.w * scale }} data-audience={spec.audience}>
        <DraftLine spec={spec} />
        {!h.canUndo && phone > 0 && <p className="page-hint">Click a part of the page to change it, or a number to see how it was counted.</p>}
        {spec.audience === "partner" && !partnerRole && <div className="copies-note">{!forPartners ? <p>Only national and state officers can make a version for partners. Go back to the internal version to save or send this.</p>
          : left.length ? <><p>{spec.sections.length && !cut.sections.length ? "Nothing in this report is open to partners, so there is nothing to send them." : "Partners get fewer parts than you see here. Download it to check before you send it."}</p><details><summary>See which {left.length === 1 ? "one is" : `${left.length} are`} left out</summary><ul>{left.map((x, i) => <li key={i}>{x}</li>)}</ul></details></>
          : <p>Partners get every part. Counts from 1 to 9 show as “under 10”.</p>}</div>}
        <Page spec={spec} covers={scoped?.covers} scoped={scoped?.spec} waiting={!!scoped?.pending} phone={phone} mode="edit" scale={scale} selected={sel} dropping={dropping} final={printing} sheetGap={printing ? 0 : 30} onSelect={select} onPages={setPages}
          onQuery={(id, q) => { const s = spec.sections.find((x) => x.id === id); if (s) setSec({ ...s, query: q }); }} onGrab={(id, e) => drag(e, spec.sections.find((s) => s.id === id)?.title ?? "", (b) => moveBefore(id, b), id)} onKeyMove={move} onPutBack={(id) => { const s = spec.sections.find((x) => x.id === id); if (s) setSec(putBack(s)); }} />
        {scoped && scoped.notes.length > 0 && <p className="desk-note">{scoped.notes.slice(0, 2).join(" ")}</p>}
        {app.theme === "night" && <p className="desk-note">Shown dark on this screen. Files and paper come out black on white.</p>}
      </div>
    </div>

    <aside className="panel" aria-label={cur ? "This part" : "This report"}>
      {cur ? <>
        <div className="tabs" role="tablist"><button role="tab" aria-selected={tab === "change"} onClick={() => setTab("change")}>Change</button>{cur.show !== "text" && <button role="tab" aria-selected={tab === "counted"} onClick={() => setTab("counted")}>How is this counted?</button>}<button className="icon-btn drawer-x" aria-label="Close" onClick={closeTools}><Icon n="x" /></button></div>
        <div className="panel-in" key={cur.id + tab}>{tab === "change" || cur.show === "text" ? <ChangePanel section={cur} spec={spec} onChange={setSec} onSpec={onSpec} say={say} /> : cur.data ? <SuppliedCounted section={cur} focus={focus} /> : <CountedPanel section={shownSection!} spec={shownSpec} focus={focus} onFocus={setFocus} />}</div>
        <div className="panel-foot"><button className="icon-btn" aria-label="Move up" title="Move up" disabled={spec.sections[0]?.id === cur.id} onClick={() => move(cur.id, -1)}><Icon n="up" /></button><button className="icon-btn" aria-label="Move down" title="Move down" disabled={spec.sections.at(-1)?.id === cur.id} onClick={() => move(cur.id, 1)}><Icon n="down" /></button><button className="icon-btn" aria-label="Duplicate" title="Duplicate" onClick={() => insert({ ...clone(cur), id: uid() })}><Icon n="copy" /></button><button className="btn small quiet danger" onClick={() => { h.change((x) => ({ ...x, sections: x.sections.filter((s) => s.id !== cur.id) })); setSel(null); setOpen(""); say(`Removed "${cur.title || "a part"}". Undo brings it back.`); }}><Icon n="trash" s={16} />Remove</button></div>
      </> : <><div className="tabs"><h2>This report</h2><button className="icon-btn drawer-x" aria-label="Close" onClick={closeTools}><Icon n="x" /></button></div><div className="panel-in"><ReportPanel spec={spec} onSpec={onSpec} say={say} /><p className="hint">Records that came in later are included.</p></div></>}
    </aside>
    <div className="scrim" onClick={() => setOpen("")} />
    <div className="drop-line" ref={line} hidden />

    {dlg === "borrow" && <Borrow spec={spec} onClose={() => setDlg("")} onTake={(s) => insert(s)} />}
    {(dlg === "save" || dlg === "template") && <SaveDialog spec={spec} saved={saved} template={dlg === "template"} onClose={() => setDlg("")} onSave={async (t, n, a) => { await doSave(t, n, a, dlg === "template"); }} />}
    {dlg === "versions" && saved && <Versions saved={saved} onClose={() => setDlg("")} onPick={(s, n) => { h.change(() => ({ ...s, id: saved.id })); setDlg(""); say(`Version ${n} is on the page. Save to keep it.`); }} />}
    {(dlg === "share" || dlg === "schedule") && <SendDialog key={dlg} seen={seen.current} onRepeat={mayAny("schedule") ? () => { seen.current = true; setDlg("schedule"); } : undefined} kind={dlg} spec={spec} saved={dirty || !mine ? null : saved} mine={mine || !saved} ensureSaved={ensureSaved} onClose={() => setDlg("")} onFix={fixWords} showCounted={() => { const s = spec.sections.find((x) => x.query.measure); if (s) select(s.id, { measure: s.query.measure }); }} />}
    {gate && <ClaimGate what={gate.what} onClose={() => setGate(null)} onFix={fixWords} onGo={() => { const g = gate.go; setGate(null); g(); }} />}
  </div></ClaimsCtx.Provider>;
}
const FILE: Record<string, string> = { pdf: "Laid out for printing", xlsx: "Every table on its own sheet", docx: "To keep writing in Word", pptx: "One slide for each part", csv: "Only the numbers", superset: "To import into Superset" };
