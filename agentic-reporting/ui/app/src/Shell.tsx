import Chat from "./chat/index";
import type { FC, ReactNode } from "react";
import { useState } from "react";
import { Choices, Pop } from "./Popover";
import { Ask, Today } from "./guide/places.tsx";
import { areaLabel, date } from "./guide/ask.ts";
import { hasDashboards, inHouse, sayGone, signedIn } from "./access.ts";
import * as g from "./guide/store.ts";
import { Notices } from "./Notices";
import type { Lang } from "./guide/strings.ts";

export type At = "home" | "ask" | "reports" | "dashboards" | "data";
const as = (f: unknown) => f as FC;
const Home = as(Today), AskPage = as(Ask);
/** The page people arrive from. */
const FRONT = (import.meta.env.VITE_HOME_URL ?? "http://127.0.0.1:8500") + "/agentic-reporting/home";
const THEMES = [["digit", "DIGIT"], ["ministry", "Office"], ["field", "Bright light"], ["night", "Night room"]];
const ROLE: Record<string, string> = { national: "National programme", state: "State programme", district: "District data officer", supervisor: "Field supervisor", partner: "Partner", analyst: "Data analyst" };

/** The bar every place shares: where you are, who you are viewing as, and how the screen looks. */
export function Shell({ at, children }: { at: At | "edit"; children: ReactNode }) {
  const t = g.s.value, c = g.ctx.value, p = g.person.value, [who, setWho] = useState<HTMLElement | null>(null), [look, setLook] = useState<HTMLElement | null>(null);
  const tabs: [At, string][] = [["home", t.tabs.today], ["ask", t.tabs.ask], ["reports", t.tabs.reports], ...(hasDashboards.value ? [["dashboards", t.tabs.dashboards] as [At, string]] : []), ["data", t.tabs.data]], here = at === "edit" ? "reports" : at;
  const place = c ? areaLabel(c, g.home.value, true) : "", roleName = t.roles?.[p.role as keyof typeof t.roles] ?? ROLE[p.role] ?? p.role;
  const nav = (cls: string) => <nav className={cls} aria-label={t.app}>{tabs.map(([k, l]) => <a key={k} href={"#/" + k} aria-current={here === k ? "page" : undefined}>{l}</a>)}</nav>;
  const note = g.say.value;
  return <>
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>{t.skip}</a>
    <header className="top"><a className="brand" href="#/home"><svg width="26" height="30" viewBox="0 0 26 30" aria-hidden="true"><path d="M7 1h18v23H7z" className="b-back" /><path d="M1 6h18v23H1z" className="b-front" /><path d="M5 24v-6M10 24V12M15 24v-9" className="b-ink" /></svg><span>{t.app}</span></a>
      {nav("nav-top")}
      <button className="demo-mark" onClick={(e) => setWho(who ? null : e.currentTarget)}>{g.dataLabel.value}</button>
      <button className="who-btn" onClick={(e) => setWho(who ? null : e.currentTarget)} aria-haspopup="dialog"><b><span className="long">{roleName}</span><span className="short">{t.today.short[p.role] ?? roleName}</span></b><small>{place}</small></button>
      <button className="look-btn" aria-label={"Screen and language"} title={"Screen and language"} onClick={(e) => setLook(look ? null : e.currentTarget)}>Aa</button>
    </header>
    <Notices />
    {who && <Pop anchor={who} label="Who is looking" wide onClose={() => setWho(null)}><p className="pop-note">{t.dataNote.replace("{label}", g.dataLabel.value).replace("{last}", c ? date(c, c.m.lastRecord, true) : "").replace(".", g.dataVersion.value + ".")} {signedIn.value ? "" : t.roleNote}</p>
      {signedIn.value ? <div className="signed"><b>{signedIn.value.name}</b><span>{roleName}{place && `, ${place}`}</span><div className="row-btns"><a className="btn small" href="/auth/logout" onClick={sayGone}>{t.signOut}</a>{inHouse && <a className="btn small quiet" href={FRONT}>{t.frontDoor}</a>}</div></div> : <><Choices value={p.id} options={g.people.value.map((x) => ({ key: x.id, label: t.roles?.[x.role as keyof typeof t.roles] ?? ROLE[x.role] ?? x.role, plain: x.code && x.code !== "*" ? x.code.split("|").reverse().slice(0, 2).join(", ") : t.allAreas }))} onPick={(k) => { g.personId.value = k; g.turns.value = []; setWho(null); }} />
      {inHouse && <p><a href="/auth/login">Sign in with your own account</a></p>}</>}</Pop>}
    {look && <Pop anchor={look} label="Screen and language" onClose={() => setLook(null)}><h3>Screen</h3><Choices value={g.theme.value} options={THEMES.map(([key, label]) => ({ key, label }))} onPick={(k) => { g.theme.value = k; }} />
      <h3>Language</h3><Choices value={g.lang.value} options={[{ key: "en", label: "English" }, { key: "fr", label: "Français", plain: "Accueil et Demander seulement. À relire." }]} onPick={(k) => { g.lang.value = k as Lang; }} /></Pop>}
    <main id="main" tabIndex={-1} lang={g.lang.value === "fr" && here !== "home" && here !== "ask" ? "en" : undefined}>
      {g.lang.value === "fr" && here !== "home" && here !== "ask" && at !== "edit" && <p className="en-only" lang="fr">Cette partie existe seulement en anglais pour le moment.</p>}
      {children}</main>
    <Chat />
    {at !== "edit" && nav("nav-low")}
    {note && <div className="toast" role="status">{note.text}{note.action && <button className="btn small quiet" onClick={() => { note.action!.run(); g.say.value = null; }}>{note.action.label}</button>}<button className="icon-btn tiny" aria-label="Dismiss" onClick={() => { g.say.value = null; }}>×</button></div>}
  </>;
}
function Ready({ children, cls }: { children: ReactNode; cls: string }) {
  const c = g.ctx.value, t = g.s.value;
  if (!c || (c.m.home && cls !== "at-home")) return <div className="boot"><p>{g.down.value ? t.offline : g.starting.value ? t.starting : t.loading}</p></div>;
  return <div className={"gd " + cls}><div className="gd-in frame">{children}<footer className="notes-foot"><span className="tag" data-tag="simulated">{t.simulated}</span> {t.dataNote.replace("{label}", g.dataLabel.value).replace("{last}", date(c, c.m.lastRecord, true)).replace(".", g.dataVersion.value + ".")} {t.frNote}</footer></div></div>;
}
export const HomePlace = () => <Ready cls="at-home"><Home key={g.person.value.id} /></Ready>;
export const AskPlace = () => <Ready cls="at-ask"><AskPage key={g.person.value.id} /></Ready>;
