import Chat from "./chat/index";
import { MARK, countInbox, inboxInner, tabsOf } from "./frame/frame.mjs";
import { areaName } from "./frame/words.mjs";
import type { FC, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Choices, Pop } from "./Popover";
import { Ask } from "./guide/places.tsx";
import { Today, Waiting } from "./guide/home.tsx";
import { date } from "./guide/ask.ts";
import { before, hasDashboards, inHouse, leave, signedIn } from "./access.ts";
import * as g from "./guide/store.ts";
import { Notices } from "./Notices";
import { PARED } from "./pared.ts";
import type { Lang } from "./guide/strings.ts";
import { beside } from "./frame/beside.ts";

export type At = "home" | "ask" | "reports" | "dashboards" | "data" | "templates" | "schedules" | "inbox" | "campaigns" | "integrations";
/** The pages about reports, under one entry of the menu. */
const ABOUT: [At, string][] = [["reports", "Reports"], ["templates", "Templates"], ["schedules", "Schedules"], ["inbox", "Inbox"]], isAbout = (at: string) => ABOUT.some(([k]) => k === at) || at === "campaigns" || at === "integrations";
const as = (f: unknown) => f as FC;
const Home = as(Today), AskPage = as(Ask), HomeWait = as(Waiting);
/** The page people arrive from. */
const FRONT = (import.meta.env.VITE_HOME_URL ?? "http://127.0.0.1:8500") + "/agentic-reporting/home";
const THEMES = [["digit", "DIGIT"], ["ministry", "Office"], ["field", "Bright light"], ["night", "Night room"]];
const ROLE: Record<string, string> = { national: "National programme", state: "State programme", district: "District data officer", supervisor: "Field supervisor", partner: "Partner", analyst: "Data analyst" };

/** The way to the emails sent to this person: a page of the server, the same entry as on the reading pages. The number is asked for again when they come back to this tab. */
function Inbox({ who, label }: { who: string; label: string }) {
  const a = useRef<HTMLAnchorElement>(null);
  useEffect(() => { const ask = () => { if (a.current && !document.hidden) countInbox(a.current); }; ask(); document.addEventListener("visibilitychange", ask); return () => document.removeEventListener("visibilitychange", ask); }, [who]);
  return <a ref={a} className="to-inbox" href="#/inbox" aria-label={label} dangerouslySetInnerHTML={{ __html: inboxInner(label) }} />;
}

/** The bar every place shares: where you are, who you are viewing as, and how the screen looks. */
export function Shell({ at, children }: { at: At | "edit"; children: ReactNode }) {
  const t = g.s.value, c = g.ctx.value, p = g.person.value, [who, setWho] = useState<HTMLElement | null>(null);
  const lang = g.lang.value, tabs = tabsOf({ lang, dashboards: hasDashboards.value }), here = at === "edit" || isAbout(at) ? "reports" : at, one = at === "edit" || (at === "templates" && /^#\/setup\/./.test(location.hash)), admin = p.role === "admin";
  const place = areaName(p.code, lang), shut = () => { who?.focus(); setWho(null); }, roleName = t.roles?.[p.role as keyof typeof t.roles] ?? ROLE[p.role] ?? p.role;
  const nav = (cls: string) => <nav className={cls} aria-label={t.app}>{tabs.map((x) => <a key={x.key} href={"#/" + x.key} aria-current={here === x.key ? "page" : undefined}>{cls === "nav-low" && <i dangerouslySetInnerHTML={{ __html: x.icon }} />}<span>{x.label}</span></a>)}</nav>;
  const note = g.say.value, old = beside(before.value, admin);
  return <>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>{t.skip}</a>
    <header className="top"><a className="brand" href="#/home"><i dangerouslySetInnerHTML={{ __html: MARK }} /><span>{t.app}</span></a>
      {nav("nav-top")}
      <span className="demo-mark">{g.dataLabel.value}</span>
      <Inbox key={p.id + lang} who={p.id} label={lang === "fr" ? "Messages reçus" : "Inbox"} />
      <button className="who-btn" onClick={(e) => setWho(who ? null : e.currentTarget)} aria-haspopup="dialog"><b><span className="long">{roleName}</span><span className="short">{t.today.short[p.role] ?? roleName}</span></b><small>{place}</small></button>
    </header>
    {old.length > 0 && <p className="being-checked">New version, still being checked.{old.map(([to, name]) => <a key={to} href={to}>{name}</a>)}</p>}
    <Notices />
    {who && <Pop anchor={who} label="Who is looking" wide tall onClose={shut}><div className="pop-roles"><p className="pop-note">{t.dataNote.replace("{label}", g.dataLabel.value).replace("{last}", c ? date(c, c.m.lastRecord, true) : "").replace(".", g.dataVersion.value + ".")} {signedIn.value ? "" : t.roleNote}</p>
      {signedIn.value ? <div className="signed"><b>{signedIn.value.name}</b><span>{roleName}{place && `, ${place}`}</span>{!admin && <a className="pop-link" href="/audit.html">{t.audit}</a>}<div className="row-btns"><a className="btn small" href="/auth/logout" onClick={leave}>{t.signOut}</a>{inHouse && <a className="btn small quiet" href={FRONT}>{t.frontDoor}</a>}</div></div> : <><Choices value={p.id} options={g.people.value.map((x) => ({ key: x.id, label: t.roles?.[x.role as keyof typeof t.roles] ?? ROLE[x.role] ?? x.role, plain: areaName(x.code, lang) }))} onPick={(k) => { g.personId.value = k; g.turns.value = []; shut(); }} />
      {inHouse && <a className="pop-link" href="/auth/login">Sign in with your own account</a>}</>}
      <details className="pop-look"><summary>Screen and language</summary><h3>Screen</h3><Choices value={g.theme.value} options={THEMES.filter(([k]) => PARED.looks.includes(k) || k === g.theme.value).map(([key, label]) => ({ key, label }))} onPick={(k) => { g.theme.value = k; shut(); }} />
      <h3>Language</h3><Choices value={g.lang.value} options={[{ key: "en", label: "English" }, { key: "fr", label: "Français", plain: "Accueil et Demander seulement. À relire." }]} onPick={(k) => { g.lang.value = k as Lang; shut(); }} /></details></div></Pop>}
    <main id="main" tabIndex={-1} lang={g.lang.value === "fr" && here !== "home" && here !== "ask" ? "en" : undefined}>
      {g.lang.value === "fr" && here !== "home" && here !== "ask" && at !== "edit" && <p className="en-only" lang="fr">Cette partie existe seulement en anglais pour le moment.</p>}
      {isAbout(at) && !one && <nav className="about frame" aria-label="Reports">{ABOUT.filter(([k]) => k === "templates" || !admin).map(([k, x]) => <a key={k} href={"#/" + k} aria-current={k === at ? "page" : undefined}>{x}</a>)}</nav>}
      {children}</main>
    <Chat />
    {!one && nav("nav-low")}
    {note && <div className="toast" role="status">{note.text}{note.action && <button className="btn small quiet" onClick={() => { note.action!.run(); g.say.value = null; }}>{note.action.label}</button>}<button className="icon-btn tiny" aria-label="Dismiss" onClick={() => { g.say.value = null; }}>×</button></div>}
  </>;
}
/** For an account whose work is not reports, such as one that looks after people and access. */
export const Closed = ({ why, children }: { why: string; children?: ReactNode }) => <div className="boot"><h1>You have no reports to see here.</h1><p>{why}</p>{children}</div>;
function Ready({ children, cls }: { children: ReactNode; cls: string }) {
  const c = g.ctx.value, t = g.s.value;
  if (g.closed.value) return <Closed why={g.closed.value} />;
  if (!c && cls === "at-home" && !g.down.value) return <div className="gd at-home"><div className="gd-in frame"><HomeWait /></div></div>;
  if (!c || (c.m.home && cls !== "at-home")) return <div className="boot"><p>{g.down.value ? t.offline : g.starting.value ? t.starting : t.loading}</p></div>;
  return <div className={"gd " + cls}><div className="gd-in frame">{children}{t.frNote && <footer className="notes-foot">{t.frNote}</footer>}</div></div>;
}
export const HomePlace = () => <Ready cls="at-home"><Home key={g.person.value.id} /></Ready>;
export const AskPlace = () => <Ready cls="at-ask"><AskPage key={g.person.value.id} /></Ready>;
