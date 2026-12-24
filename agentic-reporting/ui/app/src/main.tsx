import { inFeedback } from "./frame/layer.ts";
import "./base.ts";
import "./leaving.ts";
import "./styles.css";
import "./frame/frame.css";
import "./frame/map.css";
import "./layout.css";
import "./guide/guide.css";
import "./guide/home.css";
import "./data.css";
import "./shell.css";
import "./digit.css";
import "./reports.css";
import "./edit/edit.css";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { getJson, loadPack, PackCtx, uid } from "./lib";
import { inDates, modern, setDates } from "./dates";
import type { Report } from "./types";
import { beganFrom } from "./setup/began.ts";
import { draftOf, AppCtx, FALLBACK_ROLES, fromReport, newSpec, reportsFor, openSaved, readFormats, type App, type Format, type Role, type Saved } from "./store";
import { AskPlace, Closed, HomePlace, Shell, type At } from "./Shell";
import { openPlace } from "./openReport";
import { openDraft } from "./supersetParts";
import { NoDraft, type Lost } from "./NoDraft";
import { campFor } from "./guide/ask.ts";
import { door, hasDashboards, whoIsSignedIn } from "./access.ts";
import { loadBoards } from "./boards.ts";
import { SignIn } from "./SignIn";
import { drafts, lookAgain, met, startMine } from "./mine.ts";
import { newDraftId } from "./report/shelf.ts";
import * as g from "./guide/store.ts";
import type { SetupPlace } from "./setup/index";
import type { Pack, Section, Spec } from "./types";

/** These pages are written for Preact itself; here they count as ordinary components. */
const page = (load: () => Promise<{ default: unknown }>) => lazy(load as () => Promise<{ default: ComponentType<any> }>);
const Setup = page(() => import("./setup/index")), Schedules = page(() => import("./sending/index").then((m) => ({ default: m.Schedules }))), InboxPage = page(() => import("./sending/index").then((m) => ({ default: m.Inbox }))), Dashboards = lazy(() => import("./Dashboards")), DataPage = lazy(() => import("./Data")), EditReport = lazy(() => import("./setup/setup").then((m) => ({ default: m.EditReport as unknown as ComponentType<Parameters<typeof import("./Editor")["Editor"]>[0] & { onOriginal: () => void }> }))), Gallery = lazy(() => import("./Gallery").then((m) => ({ default: m.Gallery })));
/** The editing page's script is fetched beside the data, not after it. */
if (/^#\/(edit|report|setup)\b/.test(location.hash) || /[?&](report|template)=[^&]/.test(location.search)) void import("./setup/setup").catch(() => {});
const reportId = () => /^#\/report\/([^?]+)/.exec(location.hash)?.[1];
type Open = { key: string; spec: Spec; saved: Saved | null; fresh: boolean; send?: boolean; /** Where it is kept while unfinished. */ draft: string };
const draftId = () => /^#\/edit\/([\w-]+)/.exec(location.hash)?.[1];
/** What the page they were reading was about. A report opened from it must be about the same. */
type Link = { campaign: string; place?: { dimension: string; op: string; value: string }; dates?: { from: string; to: string } | "all" };
const readThing = () => /^#\/data\/([\w-]+)/.exec(location.hash)?.[1] ?? "";
const SETUP = ["templates", "campaigns", "integrations"] as const, isSetup = (at: string): at is SetupPlace => (SETUP as readonly string[]).includes(at);
const PLACES: At[] = ["home", "ask", "reports", "dashboards", "data", ...SETUP, "schedules", "inbox"];
/** The addresses Report setup had while it was an app of its own: #/reports/<type or report>. */
const moved = () => { const m = /^#\/(?:reports(?=\/)|setup)(\/[\w-].*)?$/.exec(location.hash); if (m && !(m[1] && location.hash.startsWith("#/setup"))) history.replaceState(null, "", m[1] ? "#/setup" + m[1] : "#/templates"); }; moved();
/** ?report= and ?template= open a report. Home isn't drawn first then, nor are its figures asked for. */
const linked = () => /[?&](report|template)=[^&]/.test(location.search);
const readHash = (): At | "edit" => { if (linked()) return "edit"; const h = /^#\/(\w*)/.exec(location.hash)?.[1] ?? ""; return h === "edit" || h === "report" ? "edit" : h === "setup" ? "templates" : PLACES.includes(h as At) && (h !== "dashboards" || hasDashboards.value) ? (h as At) : "home"; };

function Root() {
  const [pack, setPack] = useState<Pack | null>(null), [err, setErr] = useState(""), [at, setAt] = useState<At | "edit">(readHash), [open, setOpen] = useState<Open | null>(null), [thing, setThing] = useState(readThing), [hash, setHash] = useState(location.hash);
  const unfinished = drafts.list(), into = drafts.all.value[drafts.aim.value] ?? null; // into: where an answer from Ask goes
  const [svc, setSvc] = useState<{ formats: Format[] | null; share: boolean; roles: Role[]; checked: boolean }>({ formats: null, share: false, roles: FALLBACK_ROLES, checked: false });
  // One person, campaign and theme for the whole app, kept in one place.
  const person = g.person.value, theme = g.theme.value, me = g.me.value;
  const toast = useCallback((t: string) => g.toast(t), []);
  const [none, setNone] = useState(""), [tries, setTries] = useState(0); // none: this role has no reports at all, so nothing to try again. tries: while the data can't be reached it is asked again by itself, a little later each time
  const load = (quiet = false) => { const who = g.person.value.id, same = () => who === g.person.value.id; if (!quiet) { setErr(""); setNone(""); } loadPack().then((x) => { if (same()) { setPack(x); setErr(""); setTries(0); } }).catch((e) => { if (!same()) return; if (e.none) { setErr(""); setNone(e.message); } else { setErr(e.message); setTries((n) => n + 1); } }); };
  useEffect(() => { if (!err) return; const t = setTimeout(() => load(true), Math.min(3000 + 1000 * tries, 15000)); return () => clearTimeout(t); }, [err, tries]);
  const recheck = useCallback(() => { getJson("/studio/services").then((s) => setSvc({ formats: s.formats ? readFormats(s.formats) : null, share: !!s.roles, roles: s.roles?.roles?.length ? s.roles.roles : FALLBACK_ROLES, checked: true })).catch(() => setSvc((o) => ({ ...o, checked: true }))); g.loadServices(); }, []);
  // The editor's description of the data waits until Home or Ask has what it needs: on a slow phone the first figure comes first.
  const asked = useRef(false), need = person.role !== "admin" && (at !== "home" && at !== "ask" && at !== "dashboards" && at !== "schedules" && at !== "inbox" || !!g.model.value && !g.model.value.home || /[?&](report|template)=/.test(location.search));
  useEffect(() => { if (need && !asked.current) { asked.current = true; load(); } }, [need]);
  useEffect(() => { if (at !== "home" && g.model.value?.home) g.loadModel(); }, [at, g.model.value]);
  useEffect(() => { recheck(); g.loadModel(); const t = setInterval(recheck, 60000), m = setInterval(g.loadModel, 60000); return () => { clearInterval(t); clearInterval(m); }; }, []);
  const was = useRef(person.id); // the description of the data is cut to one person, so a new person gets a new one
  useEffect(() => { g.me.value = null; g.inbox.value = []; g.loadMe(); if (was.current !== person.id) { was.current = person.id; g.model.value = null; g.pending.value = null; g.closed.value = ""; g.loadModel(); if (asked.current) { setPack(null); load(); } } }, [person.id]);
  useEffect(() => { if (g.pending.value && at !== "ask") { g.model.value = g.pending.value; g.pending.value = null; } }, [g.pending.value, at]);
  const app: App = useMemo(() => ({ role: person.role, setRole: (r) => { g.personId.value = r; }, roles: svc.roles, me: me && me.role === person.role ? me : null, share: svc.share, formats: me?.files && svc.formats ? svc.formats.filter((f) => me.files!.includes(f.key)) : svc.formats, checked: svc.checked, theme, setTheme: (t) => { g.theme.value = t; }, toast, recheck }), [person.id, svc, me, theme]);

  const sendRef = useRef(false); // a reading page's Send button: the editor opens with that window
  const edit = (given: Spec, saved: Saved | null, fresh: boolean, draft = newDraftId()) => { const own = person.role === "partner" ? { ...given, audience: "partner" as const } : given, spec = pack ? modern(pack, own) : own; setOpen({ key: uid(), spec, saved, fresh, send: sendRef.current, draft }); sendRef.current = false; setAt("edit"); const to = saved ? "#/report/" + saved.id : "#/edit/" + draft; history[location.hash === to ? "replaceState" : "pushState"](null, "", to); /* came by this address already: one Back leads out again */ scrollTo(0, 0); };
  const use = (s: Spec) => edit({ ...structuredClone(s), sections: s.sections.map((x) => ({ ...x, id: uid() })) }, null, true);
  const fromLink = (r: Report, l: Link) => {
    const s = fromReport(pack!, r, l.campaign); if (s.campaign !== l.campaign) throw new Error(`"${r.title}" can't be made for ${l.campaign}.`);
    const t = l.dates ? setDates(pack!, s, l.dates === "all" ? undefined : l.dates) : s; use(l.place ? { ...t, filters: [...t.filters, l.place] } : t);
  };
  /** An unfinished report, further on. One that changes a saved report opens with it; when that is gone, it goes on by itself. */
  const carryOn = (id: string) => { const d = drafts.get(id), at = drafts.at(id); if (!d) return false; /* work brought over from the old app names its report in the page alone */ const of = d.saved?.id ?? (/^r_/.test(d.spec.id ?? "") ? d.spec.id : ""); if (!of) edit(d.spec, null, false, at); else { openSaved(app, of).catch(() => null).then((s) => { if (!s?.spec) toast("The report this belongs to can't be opened now. Your unfinished work is here."); edit(d.spec, s?.spec ? { ...s, version: beganFrom(d.saved?.version, s) } : null, false, at); }); } return true; };
  const came = useRef(linked()); // by such a link: if it leads nowhere, the list of reports is shown
  const openId = (id: string, template = false, link?: Link) => openSaved(app, id, template).then((s) => { if (!s?.spec) throw new Error("That report isn't among yours, and the sharing service doesn't have it."); if (template) { const r = pack?.reports.find((x) => x.key === s.catalogueKey); return r ? link ? fromLink(r, link) : use(fromReport(pack!, r, campRef.current)) : use({ ...s.spec, id: "" }); } const d = drafts.ofSaved(s.id); d ? edit(d.spec, { ...s, version: beganFrom(d.saved?.version, s) }, false, d.id) : edit(s.spec, s, false); }).catch((e) => { sendRef.current = false; toast(e.message); if (template || came.current || readHash() === "edit") g.go("reports"); came.current = false; });

  const camp = g.ctx.value ? campFor(g.ctx.value, g.home.value) : g.campaign.value;
  useEffect(() => { if (!pack) return; const r = reportsFor(pack, person.role, camp || pack.campaigns[0]?.name || ""); g.ready.value = { all: r.list.length, full: r.full }; }, [pack, person.id, camp]);

  const campRef = useRef(camp); campRef.current = camp;
  // Home and Ask hand their work to the editor through here.
  useEffect(() => { g.target.value = into?.spec.sections.length ? into.spec.title : null; }, [into]);
  useEffect(() => {
    if (!pack) return;
    g.bridge.add = (secs, title, campaign) => {
      const parts = secs.map(({ ask: _a, scoped: _s, ...s }) => ({ ...s, id: uid(), query: { ...s.query, filters: (s.query.filters ?? []).filter((f) => f.dimension !== "campaign") } })) as Section[];
      const base = into?.spec.sections.length && into.spec.campaign === campaign ? into.spec : newSpec({ title: `${campaign}, ${title.charAt(0).toUpperCase() + title.slice(1)}`, subtitle: secs[0]?.title ?? "", campaign, filters: [{ dimension: "campaign", op: "eq", value: campaign }], audience: person.role === "partner" ? "partner" : "internal" });
      const next = inDates(pack, { ...base, sections: [...base.sections, ...parts.map((s) => s.query.time || base.range ? { ...s, ownDates: true } : s)] });
      // Each part keeps the dates it was asked for.
      const on = base === into?.spec, id = on ? drafts.aim.peek() : newDraftId(); drafts.write(id, next, on ? into!.saved : null); carryOn(id); toast(on ? `Added to "${base.title}"` : "Started a report with this part");
    };
    g.bridge.template = (key, area, campaign) => { const r = pack.reports.find((x) => x.key === key); if (!r) return; const s = fromReport(pack, r, campaign); use(area && !g.home.value ? { ...s, filters: [...s.filters, { dimension: area.dim, op: "eq", value: area.value }] } : s); };
    g.bridge.start = (spec) => use(spec);
    g.bridge.open = (id) => { openId(id, id.startsWith("t_")); }; // what somebody shared can be a template too
    g.bridge.fresh = () => { drafts.aim.value = ""; toast("The next answer starts a new report"); };
  });

  useEffect(() => { openPlace.value = { at, thing, campaign: camp }; }, [at, thing, camp]);
  // A draft another tool made: #/reports?draft=<id>. Parts that brought their own figures stay internal unless told otherwise.
  const [lost, setLost] = useState<Lost | null>(null);
  useEffect(() => { if (at !== "reports") setLost(null); }, [at]);
  const draftFrom = (again?: string) => { const id = again ?? /^#\/reports\?(?:.*&)?draft=([\w.-]+)/.exec(location.hash)?.[1]; if (!id) return; setLost(null); history.replaceState(null, "", "#/reports"); openDraft(id).then((s) => edit({ ...newSpec(), ...s, id: "", sections: s.sections.map((x) => ({ ...x, id: uid(), query: x.query ?? {}, internalOnly: x.data ? x.internalOnly ?? true : x.internalOnly })) }, null, true)).catch((e) => setLost({ id, code: e.code ?? "", text: e.message, goTo: e.goTo })); };
  const openRef = useRef<Open | null>(null) as { current: Open | null; kept?: Spec; id: (id: string) => void; on: (id: string) => boolean };
  if (openRef.current?.key !== open?.key) openRef.kept = undefined;
  openRef.current = open; openRef.id = openId; openRef.on = carryOn;
  const draftRef = useRef(draftFrom); draftRef.current = draftFrom;
  // Another tab or device changed the same report: this page goes on with its own, and both are in the list.
  useEffect(() => { const m = met.value; if (!m) return; met.value = null; if (m.to && draftId() === m.from) history.replaceState(null, "", "#/edit/" + m.to); toast(m.to ? "This report was also changed in another tab or on another device. Both are kept: see Reports." : "It was changed in another tab or on another device, so it stays."); }, [met.value]);
  useEffect(() => { if (at === "reports") lookAgain(); }, [at]);
  // Open what a link names: ?report= and ?template= (from a message), or #/report/<id>.
  const done = useRef(false);
  useEffect(() => {
    if (!pack || !svc.checked || done.current) return; done.current = true;
    const q = new URLSearchParams(location.search), rid = q.get("report") ?? /^#\/report\/(.+)$/.exec(location.hash)?.[1], tid = q.get("template");
    const slug = q.get("campaign"), of = slug && pack.campaigns.find((c) => c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") === slug)?.name, k = ["facility", "ward", "lga", "state"].find((x) => q.get(x)), from = q.get("from"), to = q.get("to"), day = /^\d{4}-\d\d-\d\d$/;
    const link: Link | undefined = of ? { campaign: of, ...(k ? { place: { dimension: k, op: "eq", value: q.get(k)! } } : {}), ...(from && to && day.test(from) && day.test(to) && from <= to ? { dates: { from, to } } : q.get("dates") === "all" ? { dates: "all" as const } : {}) } : undefined;
    if (link) g.campaign.value = link.campaign; sendRef.current = q.get("do") === "send" && !!(rid || tid);
    if (slug && !of && tid) { toast("That campaign isn't among yours."); history.replaceState(null, "", location.pathname); g.go("reports"); return; }
    if (q.size) history.replaceState(null, "", location.pathname + location.hash);
    if (/[?&]draft=/.test(location.hash)) draftRef.current(); else if (rid || tid) openId((rid ?? tid)!, !!tid, link); else if (location.hash.startsWith("#/edit")) { if (!carryOn(draftId() ?? unfinished[0]?.id ?? "")) g.go("reports"); }
  }, [pack, svc.checked]);
  useEffect(() => {
    const on = () => { if (/[?&]draft=/.test(location.hash) && done.current) return draftRef.current(); moved(); const h = readHash(); setThing(readThing()); setHash(location.hash); 
      // Back to a report: as the person left it, never the original again. An address of another report opens that one.
      const rid = reportId(); if (h === "edit" && done.current) { const o = openRef.current, did = draftId(); if (!o || (rid && o.saved?.id !== rid) || (did && drafts.at(did) !== drafts.at(o.draft))) { if (rid) openRef.id(rid); else if (!openRef.on(did ?? drafts.list()[0]?.id ?? "")) g.go("reports"); return; } setOpen((x) => x && { ...x, spec: openRef.kept ?? x.spec }); }
      setAt((was) => { if (h !== "edit" && was !== h) scrollTo(0, 0); return h; }); };
    addEventListener("hashchange", on); addEventListener("popstate", on); return () => { removeEventListener("hashchange", on); removeEventListener("popstate", on); };
  }, []);

  if (err && !isSetup(at)) return <div className="boot"><h1>We cannot reach the data right now.</h1><p role="status">Your reports are safe. {err} This page tries again by itself.</p><button className="btn primary" onClick={() => load()}>Try again</button></div>;
  const opening = <div className="boot"><p>Laying out the reports…</p></div>;
  return <AppCtx.Provider value={app}>
    <Shell at={at}>
      {isSetup(at) ? <Suspense fallback={null}><PackCtx.Provider value={pack!}><Setup at={at} hash={hash} /></PackCtx.Provider></Suspense> : person.role === "admin" ? <Closed why={none || g.closed.value || "Your account sets reports up without seeing figures."}><a href="#/templates">Go to templates</a></Closed> : at === "schedules" ? <Suspense fallback={null}><Schedules key={person.id} /></Suspense> : at === "inbox" ? <Suspense fallback={null}><InboxPage key={person.id} /></Suspense> : at === "home" ? <HomePlace /> : none ? <Closed why={none} /> : at === "ask" ? <AskPlace /> : at === "dashboards" ? <Suspense fallback={null}><Dashboards key={person.id} /></Suspense> : !pack ? opening : <PackCtx.Provider value={pack}>
        <Suspense fallback={opening}>{at === "data" ? g.model.value?.home ? opening : <DataPage key={person.id} thing={thing} /> : at === "reports" && lost ? <NoDraft lost={lost} who={person.label || person.role} onAgain={() => draftFrom(lost.id)} onList={() => setLost(null)} /> : at === "reports" ? <Gallery key={person.id} drafts={unfinished} onDraft={carryOn} onDrop={(d) => g.toast(`Thrown away: "${d.spec.title}".`, { label: "Undo", run: drafts.drop(d.id) })} onUse={use} onOpen={(s) => edit(s.spec, s, false)} />
          : open ? <EditReport key={open.key} onOriginal={() => open.saved && edit(open.saved.spec, open.saved, false)} start={open.spec} savedStart={open.saved} fresh={open.fresh} send={open.send} onHome={() => g.go("reports")} draftId={open.draft} onDraft={(s, saved) => { if (s) drafts.write(open.draft, s, draftOf(saved)); else drafts.drop(open.draft); }} onKeep={(s, saved) => { openRef.kept = s; if (openRef.current) openRef.current.saved = saved; }} /> : opening}</Suspense>
      </PackCtx.Provider>}
    </Shell>
  </AppCtx.Provider>;
}
// "Make a report" inside a dashboard's frame leads here. This app is a whole page and sits in no frame but our own /feedback/, so the window follows.
if (self !== top && !inFeedback(window)) { try { top!.location.href = location.href; } catch { /* another site's frame: the browser refuses that by itself */ } }
else whoIsSignedIn().then(() => { if (door.value) return; loadBoards(); return startMine(); }).finally(() => createRoot(document.getElementById("root")!).render(door.value ? <SignIn /> : <Root />));
