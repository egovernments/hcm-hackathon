// The door's pages, in the DIGIT look (ui/shared, served by the proxy at /_shared). No script.
import { placeText } from "../../access/lib/policy.mjs";
const e = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CSS = `.dg-top{min-height:4rem}.home{width:100%;max-width:90rem;margin:0 auto}.dg-cards .dg-card{grid-template-rows:auto 1fr auto}
.try{color:var(--text-muted);font-size:var(--text-sm)}.words{display:grid;gap:var(--space-2);align-content:start}.words p{margin:0;max-width:48rem;text-wrap:pretty}
.first{grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:var(--space-5)}.group{display:grid;gap:var(--space-3)}.intro{display:grid;gap:var(--space-1)}
.me{color:var(--text);text-align:right;line-height:1.3}.me small{display:block;color:var(--text-muted);font-size:var(--text-sm)}.dg-top a.out{color:var(--link);text-decoration:underline;padding:var(--space-2) 0}
.one{width:100%;max-width:36rem;margin:0 auto}
.small-me{display:none}
@media(max-width:640px){.me small{display:none}.small-me{display:block;margin:0;color:var(--text-muted);font-size:var(--text-sm)}.dg-top-name{white-space:nowrap}.dg-top{min-height:3.5rem;padding:0 var(--space-4)}.dg-top .dg-logo-slot{display:none}.dg-main{padding:var(--space-4);gap:var(--space-4)}.first{grid-template-columns:minmax(0,1fr)}.first .dg-btn{width:100%}.dg-top-end{gap:var(--space-4)}.dg-btn{min-height:2.75rem}}`;
const page = (title, main, end = "") => `<!doctype html><html lang="en" data-theme="digit"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/_shared/tokens.css"><link rel="stylesheet" href="/_shared/digit.css"><style>${CSS}</style></head><body class="dg-page"><header class="dg-top"><span class="dg-logo-slot">Logo</span><span class="dg-top-name">Campaign reports</span>${end}</header><main class="dg-main home">${main}</main></body></html>`;
export const area = (p) => p.version === "none" ? "No campaign data" : placeText(p.places);
const me = (p, base = "") => `<div class="dg-top-end"><span class="me"><b>${e(p.name)}</b><small>${e(p.label)} · ${e(area(p))}</small></span><a class="out" href="${base}/auth/logout">Sign out</a></div>`;
const tag = (t) => t.status === "live" && !t.people_tag ? "" : `<span class="dg-tag dg-tag-quiet" data-kind="${t.people_tag ? "warning" : "info"}">${e(t.people_tag ?? "Still changing")}</span>`;
const words = (t) => `<div class="words"><p>${e(t.what.replace(/\. Needs a sign-in$/, ""))}.</p>${t.people_try ?? t.try ? `<p class="try">Try this: ${e(t.people_try ?? t.try)}</p>` : ""}</div>`;
const open = (t, cls) => `<a class="dg-btn ${cls}" href="${e(t.href)}">Open<span class="visually-hidden"> ${e(t.name)}</span></a>`;

const row = (t, cls) => `<section class="dg-card first"><div class="words"><div class="dg-row"><h2 class="dg-h2">${e(t.name)}</h2>${tag(t)}</div>${words(t)}</div>${open(t, cls)}</section>`;
const card = (t) => `<section class="dg-card"><h3 class="dg-h3">${e(t.name)}</h3>${words(t)}<div class="dg-row">${tag(t)}${open(t, "dg-push")}</div></section>`;

export function home({ person: p, tools }) {
  // The first group is what most people came for: full rows, and the one solid button. The rest are cards under their own heading.
  const [[, start = []] = [], ...rest] = Map.groupBy(tools, (t) => t.group);
  const top = start.length ? start.map((t, i) => row(t, i ? "" : "dg-btn-primary")).join("") : `<div class="dg-alert"><strong>No tool is open to you yet</strong><p>Ask an access administrator.</p></div>`;
  return page("Campaign reports", `<div class="intro"><h1 class="dg-title">Your tools</h1><p class="small-me">${e(p.label)} · ${e(area(p))}</p><p class="dg-lead">${p.version === "none" ? "You look after people and access. Campaign numbers are not part of this role." : "These are open to your role. You won't need your password again while you stay signed in."}</p></div>${top}`
    + rest.map(([g, list]) => `<section class="group"><h2 class="dg-h2">${e(g)}</h2><div class="dg-cards">${list.map(card).join("")}</div></section>`).join("")
    + `<div class="dg-alert"><strong>Example data</strong><p>All data and people here are made up. Nothing is sent outside the test inbox.</p></div>`, me(p));
}
export const signedOut = ({ login }) => page("Campaign reports: sign in", `<section class="dg-card one"><h1 class="dg-title">Campaign reports</h1><p>You are not signed in. Sign in once to open every tool your role may use.</p><div><a class="dg-btn dg-btn-primary" href="${e(login)}">Sign in</a></div></section>`);
/** `base` is needed because the proxy also shows this page at a tool's own address. */
export const message = ({ title, text, person: p, base, home: back, out }) => page(title, `<section class="dg-card one"><h1 class="dg-h2">${e(title)}</h1><p>${e(text)}</p><div class="dg-row">${back ? `<a class="dg-btn dg-btn-primary" href="${e(base + back)}">See your tools</a>` : ""}${out ? `<a class="dg-btn" href="${e(base)}/auth/logout">Sign out</a>` : ""}</div></section>`, p ? me(p, base) : "");
