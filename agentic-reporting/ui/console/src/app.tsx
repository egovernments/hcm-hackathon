import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { people, person, signedIn, switchTo } from "../../app/src/access.ts";
import { MARK } from "../../app/src/frame/frame.mjs";
import { Campaigns, Channels } from "./rest.tsx";
import { List } from "./list.tsx";
import { NOT_OUTSIDE, away, canSignIn, ended, mustSignIn, outside, start, unsaved, whoNow } from "./net.ts";
import { SetUp } from "./setup.tsx";
import "./app.css";

const mayLeave = () => !unsaved.current || confirm("Leave without saving your changes?");
addEventListener("beforeunload", (e) => { if (unsaved.current) e.preventDefault(); });
let here = location.hash;
addEventListener("hashchange", (e) => { if (location.hash === here) return e.stopImmediatePropagation(); if (!mayLeave()) { e.stopImmediatePropagation(); location.hash = here; return; } unsaved.current = false; here = location.hash; });

const ROLES: Record<string, string> = { national: "National programme manager", state: "State programme manager", district: "District data officer", supervisor: "Field supervisor", partner: "Partner", analyst: "Data analyst", admin: "Access administrator" };
const NAV = [["#/campaigns", "table", "My campaigns"], ["#/reports", "report", "Report setup"], ["#/integrations", "link", "Integrations"]] as const;
const signInAt = (hash: string) => `/auth/login?next=${encodeURIComponent("/" + hash)}`;
function SignIn({ hash }: { hash: string }) {
  return <main id="main" class="dg-main door" tabIndex={-1}><h1 class="dg-title" tabIndex={-1}>Sign in to continue</h1>
    <p>Your reports, and who gets them, are shown after you sign in.</p><a class="dg-btn dg-btn-primary" href={signInAt(hash)}>Sign In</a></main>;
}
const AWAY = "Sign-in is not available right now";
function Away() {
  return <main id="main" class="dg-main door" tabIndex={-1}><h1 class="dg-title" tabIndex={-1}>{AWAY}</h1>
    <p>Try again shortly. Nothing is shown until we know who you are.</p><button class="dg-btn dg-btn-primary" type="button" onClick={() => location.reload()}>Try Again</button></main>;
}
function App() {
  const [hash, setHash] = useState(location.hash || "#/reports"), me = person.value, closed = mustSignIn.value && !signedIn.value, m = closed ? null : /^#\/reports\/([\w-]+)(\/preview)?(?:\?campaign=(.+))?/.exec(hash);
  useEffect(() => { const f = () => { setHash(location.hash || "#/reports"); scrollTo(0, 0); }; addEventListener("hashchange", f); f(); /* the address may have changed before anybody listened */ return () => removeEventListener("hashchange", f); }, []);
  useEffect(() => { document.body.classList.toggle("dg-focused", !!m); if (!hash.includes("reports/")) document.querySelector("h1")?.focus(); }, [hash]);
  useEffect(() => { document.body.classList.toggle("ended", ended.value || away.value); }, [ended.value, away.value]);
  const nav = me?.role === "admin" ? NAV.filter(([h]) => h === "#/reports") : NAV; // the others show figures, or need them
  const on = nav.find(([h]) => hash.startsWith(h))?.[0] ?? "#/reports", key = me?.id;
  return <>
    <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Skip to the page</a>
    <header class="dg-top"><i class="mark" dangerouslySetInnerHTML={{ __html: MARK }} /><a class="dg-top-name" href="#/reports"><span class="dg-wide-only">Health campaign console</span><span class="phone">Console<small>Made-up data</small></span></a>
      <div class="dg-top-end"><span class="dg-tag dg-wide-only" data-kind="info">Prototype, made-up data</span>
        {signedIn.value ? <><span class="me-is"><b>{signedIn.value.name}</b><small>{ROLES[me?.role ?? ""] ?? me?.role}</small></span><a class="dg-link" href="/auth/logout">Sign Out</a></>
          : closed ? null : <><label class="as"><span class="dg-wide-only">Demo person</span><select class="dg-input" aria-label="Demo person. Not a real sign-in" value={me?.id} onChange={(e) => { if (!mayLeave()) { e.currentTarget.value = me!.id; return; } unsaved.current = false; switchTo(e.currentTarget.value); }}>{people.value.map((p) => <option value={p.id}>{p.label || p.id}</option>)}</select></label>
            {canSignIn.value && <a class="dg-link" href={signInAt(hash)}>Sign In</a>}{outside.value && !canSignIn.value && <small class="away dg-wide-only">Sign-in: {NOT_OUTSIDE}</small>}</>}
      </div></header>
    {outside.value && !canSignIn.value && !signedIn.value && <p class="away phone">Sign-in: {NOT_OUTSIDE}</p>}
    {ended.value && <div class="dg-alert over" data-kind="warning" role="alert"><strong>Your sign-in has ended</strong><p>What you typed is still here. Sign in in a new tab, then come back to this one. Until then the figures are hidden.</p><a class="dg-btn dg-btn-small" href="/auth/login?next=%2F" target="_blank" rel="noopener">Sign In in a New Tab</a></div>}
    {away.value && signedIn.value && !ended.value && <div class="dg-alert over" data-kind="warning" role="alert"><strong>{AWAY}</strong><p>Try again shortly. What you typed is still here. Until then the figures are hidden.</p><button class="dg-btn dg-btn-small" type="button" onClick={() => void whoNow()}>Try Again</button></div>}
    {closed && away.value ? <Away /> : closed ? <SignIn hash={hash} /> : <div class={m ? "one" : "dg-frame"}>
      {!m && <nav class="dg-nav" aria-label="Main"><ul>{nav.map(([h, i, t]) => <li><a href={h} aria-current={h === on ? "page" : undefined}><span class="dg-i" data-i={i} />{t}</a></li>)}</ul></nav>}
      {m ? <SetUp key={key + m[1] + (m[3] ?? "")} id={m[1]} look={!!m[2]} start={m[3] ? decodeURIComponent(m[3]) : ""} /> : on === "#/campaigns" ? <Campaigns key={key} /> : on === "#/integrations" ? <Channels key={key} /> : <List key={key} />}
    </div>}
  </>;
}
start().finally(() => { const el = document.getElementById("app")!; el.textContent = ""; render(<App />, el); });
