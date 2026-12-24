// The app can live under a path of its own (https://name/one/). Everything here writes addresses from "/", as before; this file adds the path in one place.
// Imported first, by each script the pages load. Links and pictures get it when they are drawn, requests when they are sent. Only where the page itself is moved does the code call at().
import { options } from "preact";

export const BASE = (import.meta.env?.BASE_URL ?? "/").replace(/\/$/, "");
/** Superset is on the same name, beside this app and not in it. */
export const under = (to: string, base: string) => (!base || !/^\/(?![/\\])/.test(to) || to === base || to.startsWith(base + "/") || /^\/superset(\/|$)/.test(to) ? to : base + to);
/** The same for the links in a piece of finished HTML. */
export const inHtml = (html: string, base: string) => html.replace(/(\s(?:href|src|action)=")(\/[^"]*)/g, (_, k: string, to: string) => k + under(to, base));
/** An address as the browser needs it. Full addresses, "#…" and those that have the path already stay as they are. */
export const at = (to: string) => under(to, BASE);
/** Where this page is, from "/", without the path. */
export const here = () => (location.pathname.startsWith(BASE + "/") ? location.pathname.slice(BASE.length) : location.pathname);

if (BASE) {
  const before = options.vnode;
  options.vnode = (v) => { if (typeof v.type === "string") { const p = v.props as Record<string, unknown>; for (const k of ["href", "src", "action"]) if (typeof p[k] === "string") p[k] = at(p[k] as string); const h = p.dangerouslySetInnerHTML as { __html?: string } | undefined; if (h?.__html) p.dangerouslySetInnerHTML = { __html: inHtml(h.__html, BASE) }; } before?.(v); };
  // Drawings put into the page as text, such as maps: whatever the line above didn't see gets its path at the latest when it is pressed.
  for (const e of ["click", "auxclick"]) addEventListener(e, (x) => { const a = (x.target as Element | null)?.closest?.("a[href]"), to = a?.getAttribute("href"); if (a && to && at(to) !== to) a.setAttribute("href", at(to)); }, true);
  const send = window.fetch.bind(window); window.fetch = (what, how) => send(typeof what === "string" ? at(what) : what, how);
  if (typeof EventSource !== "undefined") { const Real = EventSource; window.EventSource = class extends Real { constructor(url: string | URL, how?: EventSourceInit) { super(typeof url === "string" ? at(url) : url, how); } }; }
}
