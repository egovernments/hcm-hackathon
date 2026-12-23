/* Superset's dashboards: which ones this person may open, one of them live where that is safe, and a report made from it. The rules are in
   The page has to be useful without the frame, and never asks a team to loosen Superset's headers. */
import { useCallback, useEffect, useRef, useState } from "react";
import { inHouse, signedIn, signedOut } from "./access.ts";
import "./dashboards.css";

type Setup = { shared: boolean; frame: boolean; superset: string; me: string | null };
type Item = { id: string; title: string; /** Where "Make a report" goes, if this person may. */ make: string | null };
/** Who Superset has signed in here. Only asked where Superset shares this address. */
type There = "same" | "other" | "nobody" | "down" | null;
const urlOf = (s: Setup, id: string) => `${s.superset}/superset/dashboard/${id}/`;
const here = () => encodeURIComponent(location.pathname + location.search + location.hash);
const wide = () => !matchMedia("(max-width: 760px)").matches;
const readId = () => /^#\/dashboards\/(\d{1,9})$/.exec(location.hash)?.[1] ?? "";
/** A frame that is refused still says "loaded", so after this long without Superset in it we take it away. A dashboard's page itself is there within a few seconds; its charts take longer. */
const WAIT = 10_000;

async function whoThere(s: Setup): Promise<There> {
  try {
    const r = await fetch(`${s.superset}/api/v1/me/`, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15_000) }); if (r.status === 401 || r.type === "opaqueredirect") return "nobody"; if (!r.ok) return "down";
    const name = (await r.json())?.result?.username; return !name ? "nobody" : name === s.me ? "same" : "other";
  } catch { return "down"; }
}
async function ours(): Promise<{ known: boolean; items: Item[] }> { const r = await fetch("/dashboards/list", { signal: AbortSignal.timeout(20_000) }), d = await r.json().catch(() => null); if (!r.ok || !d) throw new Error(d?.error ?? "The list of dashboards isn't available just now."); return d; }
async function listOf(s: Setup): Promise<{ known: boolean; items: Item[] }> {
  if (!s.shared) return ours();
  const can = ours().then((d) => new Map(d.items.map((x) => [x.id, x.make])), () => new Map<string, string | null>());
  const all: Item[] = [];
  for (let page = 0; page < 10; page++) {
    const r = await fetch(`${s.superset}/api/v1/dashboard/?q=${encodeURIComponent(`(columns:!(id,dashboard_title),order_column:dashboard_title,order_direction:asc,page:${page},page_size:100)`)}`, { headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error("Superset's list of dashboards isn't available just now."); const d = await r.json(); if (!Array.isArray(d?.result)) throw new Error("Superset's answer could not be read.");
    all.push(...d.result.map((x: any) => ({ id: String(x.id), title: x.dashboard_title || "Untitled dashboard", make: null }))); if (all.length >= (d.count ?? 0) || !d.result.length) break;
  }
  const make = await can; return { known: true, items: all.map((x) => ({ ...x, make: make.get(x.id) ?? null })) };
}

export default function Dashboards() {
  const [setup, setSetup] = useState<Setup | null>(null), [there, setThere] = useState<There>(null), [items, setItems] = useState<Item[] | null>(null), [known, setKnown] = useState(true), [err, setErr] = useState(""), [id, setId] = useState(readId), [find, setFind] = useState("");
  const me = signedIn.value, gone = signedOut.value;
  useEffect(() => { const on = () => setId(readId()); addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  const load = useCallback(async () => {
    setErr(""); try {
      const r = await fetch("/dashboards/setup", { signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(); const s: Setup = await r.json(); setSetup(s); if (!s.me) return;
      if (s.shared) { const w = await whoThere(s); setThere(w); if (w !== "same") return; }
      const l = await listOf(s); setKnown(l.known); setItems(l.items);
    } catch (e: any) { setErr(e?.name === "TimeoutError" ? "Superset is taking too long just now." : e.message || "We can't reach the dashboards just now."); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // The same person still? Every minute, and when the page is looked at again. A sign-out in any tab counts at once.
  useEffect(() => {
    if (!setup?.shared || !setup.me) return; const look = async () => { if (document.hidden) return; const w = await whoThere(setup); setThere(w); if (w === "same" && !items) load(); };
    const t = setInterval(look, 60_000); addEventListener("focus", look); document.addEventListener("visibilitychange", look); return () => { clearInterval(t); removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [setup, !!items]);
  useEffect(() => { if (gone) { setItems(null); setThere(null); setSetup((s) => s && { ...s, me: null }); } }, [gone]);

  const page = (body: any, back = false) => <div className="dash frame"><header>{back && <a className="dash-back" href="#/dashboards">All dashboards</a>}</header>{body}</div>;
  const plain = (title: string, text: string, act?: any) => page(<section className="dash-say"><h1>{title}</h1><p>{text}</p>{act && <div className="row-btns">{act}</div>}</section>);
  if (err && !items) return plain("Dashboards", err, <><button className="btn primary" onClick={load}>Try again</button>{setup?.me && <a className="btn quiet" href={setup.superset + "/dashboard/list/"} target="_blank" rel="noopener">Open Superset</a>}</>);
  if (!setup) return page(<p role="status">Looking for your dashboards…</p>);
  if (!setup.shared && !inHouse) return plain("Dashboards", "Not available from outside yet.");
  if (!setup.me || !me) return plain("Dashboards", "Sign in to see the dashboards you may open.", <a className="btn primary" href={"/auth/login?next=" + here()}>Sign in</a>);
  if (setup.shared && there !== "same") {
    if (there === "nobody") return plain("Dashboards", "Superset needs to know you too. It brings you back here afterwards.", <a className="btn primary" href={`${setup.superset}/login/${setup.me.split(".")[0]}?next=${here()}`}>Sign in to Superset</a>);
    if (there === "other") return plain("Dashboards", "Superset is signed in as someone else in this browser. Sign out there first, then come back.", <a className="btn primary" href={`${setup.superset}/logout/`}>Sign out of Superset</a>);
    if (there === "down") return plain("Dashboards", "Superset is not answering just now.", <button className="btn primary" onClick={load}>Try again</button>);
    return page(<p role="status">Looking for your dashboards…</p>);
  }
  if (!items) return page(<p role="status">Looking for your dashboards…</p>);
  if (!known) return plain("Dashboards", "Superset doesn't know you yet. Open it once and sign in there with the same account. After that your dashboards are listed here.", <><a className="btn primary" href={setup.superset + "/"} target="_blank" rel="noopener">Open Superset</a><button className="btn quiet" onClick={load}>Look again</button></>);
  const one = id ? items.find((x) => x.id === id) : null;
  if (id && !one) return page(<section className="dash-say"><h1>This dashboard isn't open to you</h1><p>It isn't in your list. It may have been removed, or your role may not include it.</p></section>, true);
  if (one) return page(<One key={one.id} {...{ setup, item: one }} />, true);
  const words = find.trim().toLowerCase(), shown = items.filter((x) => x.title.toLowerCase().includes(words));
  // With the frame a dashboard opens here, otherwise in Superset.
  const inside = setup.frame && wide();
  return page(<><h1>Dashboards</h1>
    {items.length > 8 && <label className="find dash-find"><span className="visually-hidden">Find a dashboard</span><input type="search" value={find} placeholder="Find a dashboard" onInput={(e) => setFind((e.target as HTMLInputElement).value)} /></label>}
    {!items.length ? <section className="dash-say"><p>There is no dashboard for you yet. Whoever looks after Superset in your programme can publish one for your role.</p></section>
      : !shown.length ? <p role="status">No dashboard has “{find.trim()}” in its name.</p>
      : <ul className="dash-list">{shown.map((x) => <li key={x.id}>{inside ? <a href={"#/dashboards/" + x.id}>{x.title}</a> : <a href={urlOf(setup, x.id)} target="_blank" rel="noopener">{x.title}<span className="visually-hidden"> (opens Superset in a new tab)</span></a>}{x.make && <a className="btn" href={x.make} aria-label={"Make a report from " + x.title}>Make a report</a>}</li>)}</ul>}</>);
}

function One({ setup, item }: { setup: Setup; item: Item }) {
  const url = urlOf(setup, item.id), box = useRef<HTMLIFrameElement>(null), [state, setState] = useState<"wait" | "on" | "no">("wait"), tall = setup.frame && wide() && state !== "no";
  useEffect(() => { document.title = `${item.title}, Campaign reports`; return () => { document.title = "Campaign reports"; }; }, [item.title]);
  // On one address we may look inside: Superset's own page has #app. Its sign-in page, an error page or a refused frame does not count.
  useEffect(() => {
    if (!tall) return; const start = Date.now(), t = setInterval(() => {
      let ok = false, left = false; try { const w = box.current?.contentWindow, p = w?.location.pathname ?? ""; ok = p.startsWith(`${setup.superset}/superset/dashboard/`) && !!w!.document.querySelector("#app"); left = /\/login\//.test(p); } catch { /* refused */ }
      if (ok) setState("on"); else if (left || Date.now() - start > WAIT) setState("no");
      if (ok || left || Date.now() - start > WAIT) clearInterval(t);
    }, 400); return () => clearInterval(t);
  }, [tall]);
  return <section className={"dash-one" + (tall ? " live" : "")}><div className="dash-head"><h1>{item.title}</h1><a className="btn quiet" href={url} target="_blank" rel="noopener">Open in Superset</a>{/* Superset's own button in the frame takes the filters as they are now; one here would take the usual ones. */ item.make && !tall && <a className="btn primary" href={item.make}>Make a report</a>}</div>
    {setup.frame && wide() && state === "no" && <p className="dash-no" role="status">The dashboard can't be shown here. Open it in Superset instead.</p>}
    {tall && <div className="dash-frame">{state === "wait" && <p role="status">Superset is loading the dashboard. This can take 15 seconds.</p>}<iframe ref={box} src={url + "?standalone=1"} title={"Dashboard: " + item.title} /></div>}
  </section>;
}
