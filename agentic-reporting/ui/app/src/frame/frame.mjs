// The frame around every screen: the bar on top and the bar at the bottom of a phone. One source for the app (Shell.tsx) and for
// the reading pages, which are written by the server and have no React. Styles: frame.css, tokens only, beside this file.
//   headerHtml({ at: "reports", who: whoHtml({ role, short, place, inner }), ask: askHtml("data-ask") }) + … + lowHtml({ at: "reports" })
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (d) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
export const MARK = '<svg width="26" height="30" viewBox="0 0 26 30" aria-hidden="true"><path d="M7 1h18v23H7z" class="b-back"/><path d="M1 6h18v23H1z" class="b-front"/><path d="M5 24v-6M10 24V12M15 24v-9" class="b-ink"/></svg>';
export const NAME = { en: "Campaign reports", fr: "Rapports de campagne" };
const TABS = [
  ["home", "Home", "Accueil", "M4 11l8-7 8 7v9h-5v-6H9v6H4z"],
  ["ask", "Ask", "Demander", "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L20 20"],
  ["reports", "Reports", "Rapports", "M6 3h9l4 4v14H6zM15 3v4h4M9 17v-3M12 17v-6M15 17v-4"],
  ["dashboards", "Dashboards", "Tableaux", "M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z"],
  ["data", "Data", "Données", "M4 5h16v14H4zM4 10h16M4 14.500h16M10 10v9"],
];
/** The places in both bars, in order. Dashboards only where that tool runs. */
export const tabsOf = ({ lang = "en", dashboards = false } = {}) => TABS.filter(([k]) => k !== "dashboards" || dashboards).map(([key, en, fr, d]) => ({ key, label: lang === "fr" ? fr : en, icon: icon(d) }));
const nav = (cls, { at, lang = "en", dashboards, base = "/" }) => `<nav class="${cls}" aria-label="${esc(NAME[lang] ?? NAME.en)}">${tabsOf({ lang, dashboards }).map((t) => `<a href="${base}#/${t.key}"${t.key === at ? ' aria-current="page"' : ""}>${cls === "nav-low" ? t.icon : ""}<span>${esc(t.label)}</span></a>`).join("")}</nav>`;
/** The person: a plain line, or with `inner` (a form, links) something to open. No script needed. */
export const whoHtml = ({ role, short = role, place = "", inner = "" }) => { const said = `<b><span class="long">${esc(role)}</span><span class="short">${esc(short)}</span></b><small>${esc(place)}</small>`; return inner ? `<details class="who"><summary class="who-btn opens">${said}</summary><div class="who-in">${inner}</div></details>` : `<span class="who-btn">${said}</span>`; };
/** "Ask AI". `attrs` is what the page's own script looks for. */
export const askHtml = (attrs = "", label = "Ask AI") => `<button type="button" class="ch-launch" aria-label="${esc(label)}" ${attrs}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16v12H11l-5 4v-4H4z"/></svg><span>${esc(label)}</span></button>`;
/** The inbox, in the same place on every page. The number comes later (countInbox) and is left out when nobody knows it. */
export const inboxInner = (label = "Inbox") => `${icon("M4 6h16v12H4zM4 7l8 6 8-6")}<span>${esc(label)}</span><b hidden></b>`;
export const inboxHtml = (at, label = "Inbox") => `<a class="to-inbox" href="/r/inbox" data-inbox aria-label="${esc(label)}"${at === "inbox" ? ' aria-current="page"' : ""}>${inboxInner(label)}</a>`;
/** Runs in the browser, on both kinds of pages; it uses nothing from outside itself, because the reading pages carry it as text. */
export function countInbox(a) { return fetch("/r/inbox/unread", { headers: { accept: "application/json" } }).then((r) => r.ok ? r.json() : {}).then(({ unread, none }) => { a.hidden = none === true; const b = a.querySelector("b"), n = Number.isInteger(unread) && unread > 0 ? unread : 0, word = a.querySelector("span").textContent; b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n || ""); a.setAttribute("aria-label", n ? `${word}, ${n} unread` : word); }).catch(() => {}); }
export const headerHtml = ({ at, lang = "en", label = "Made-up data", dashboards, base = "/", who = "", ask = "", inbox = false }) => `<header class="top"><a class="brand" href="${base}#/home">${MARK}<span>${esc(NAME[lang] ?? NAME.en)}</span></a>${nav("nav-top", { at, lang, dashboards, base })}<span class="demo-mark">${esc(label)}</span>${inbox ? inboxHtml(at) : ""}${who}${ask}</header>`;
/** Goes last in <body>. On a wide screen it isn't shown. */
export const lowHtml = (o) => nav("nav-low", o);
