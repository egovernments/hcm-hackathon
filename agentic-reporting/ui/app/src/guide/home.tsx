/** @jsxImportSource preact */
/* Home: what happened, where, and what next. The figures are the same questions Ask puts to the data service. */
import { readerUrl } from "../access.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Flag, Place } from "./types.ts";
import { areaFilter, areaLabel, askKey, askTitle, byChoices, campFor, cap, date, dim, dLabel, hasTarget, headline, isInside, lead, limits, measure, mLabel, newAsk, qText, show, timeDates, type Ctx, type Row } from "./ask.ts";
import { Problem, Sheet, useAnswer } from "./parts.tsx";
import { Band } from "./charts.tsx";
import { match } from "./match.ts";
import * as chat from "../chat/talk.ts";
import { fill } from "./strings.ts";
import { areasSvg } from "../frame/map.mjs";
import { big, campsOfAll, CHECK, fitArea, glue, issueAsk, issueIn, mailLine, mailPage, spots, starters, typeFits, type Spot } from "./places.tsx";
import { addTurn, askTurn, campaign, ctx, home, inbox, person, uid } from "./store.ts";

const EN = { target: "Target", ofTarget: "of target", cycles: "Target reached in each cycle", places: "Target reached, by {x}", low: "under {a}", mid: "{a} to under {b}", high: "{b} and over", mapNote: "Drawn around the records, not official borders", open: "{place}: {v} of target. Open its report", first: "Look here first", all: "Show all {n} checks", rule: "First come places that sent no records, then those with the most people still to reach, as in the report. This is a place to start, not a judgement.", less: "Show fewer", who: "Who checks:", you: "you", role: { ward: "field supervisor, {p}", facility: "field supervisor, {p}", lga: "district data officer, {p}", state: "state programme manager, {p}" } as Record<string, string>, ask: "Ask about this campaign", askAll: "Or choose the words yourself", hint: "Where did we miss the most children?", hintNets: "Where did we miss the most households?", hintPlain: "How close did we get to the target?", go: "Ask", checkBy: "{who} to check:", inside: "In {place}:", every: "All checks", calm: "No serious problem found.", start: "Start with", still: ": {note}.", toCheck: "To check: {who}", by: {} as Record<string, string>, tries: {} as Record<string, string>, why: "Why items were not given", other: "Other reasons", notGiven: ["Why did some people not get the medicine?", "Why did some people not get a net?"], recorded: "What was recorded", data: "See all the data", none: "No records", list: "Places", q: { lga: "How close did each district get to the target?", cycle: "How close did each cycle get to the target?" } as Record<string, string> };
const FR: typeof EN = { target: "Objectif", ofTarget: "de l’objectif", cycles: "Objectif atteint à chaque cycle", places: "Objectif atteint, par {x}", low: "moins de {a}", mid: "de {a} à moins de {b}", high: "{b} et plus", mapNote: "Selon les données, pas les limites officielles", open: "{place} : {v} de l’objectif. Ouvrir son rapport", first: "À regarder d’abord", all: "Afficher les {n} vérifications", rule: "D’abord les lieux qui n’ont envoyé aucune donnée, puis ceux où il reste le plus de personnes à atteindre, comme dans le rapport. C’est un point de départ, pas un jugement.", less: "Afficher moins", who: "Qui vérifie :", you: "vous", role: { ward: "superviseur de terrain, {p}", facility: "superviseur de terrain, {p}", lga: "responsable des données du district, {p}", state: "responsable du programme de l’État, {p}" }, ask: "Posez une question sur cette campagne", askAll: "Ou choisissez les mots vous-même", hint: "Où avons-nous manqué le plus d’enfants ?", hintNets: "Où avons-nous manqué le plus de ménages ?", hintPlain: "Avons-nous approché l’objectif ?", go: "Demander", checkBy: "À vérifier par : {who}.", inside: "À {place} :", every: "Toutes les vérifications", calm: "Aucun problème sérieux trouvé.", start: "Commencez par", still: " : {note}.", toCheck: "À vérifier par : {who}", tries: { "stock-gaps": "Où le stock ne correspond-il pas ?", "stock-ledger": "Où sont allés les stocks ?", "sync-status": "Qui n’a pas synchronisé son téléphone ?", "repeat-refusals": "Où les refus se répètent-ils ?" }, why: "Pourquoi des articles n’ont pas été remis", other: "Autres raisons", notGiven: ["Pourquoi des personnes n’ont-elles pas reçu le médicament ?", "Pourquoi des personnes n’ont-elles pas reçu de moustiquaire ?"], by: { Supervisor: "superviseur", "District team": "équipe du district", "District stores": "magasin du district", "State team": "équipe de l’État" }, recorded: "Ce qui a été enregistré", data: "Voir toutes les données", none: "Aucune donnée", list: "Lieux", q: { lga: "Quels districts se sont approchés de l’objectif ?", cycle: "Chaque cycle s’est-il approché de l’objectif ?" } };
const words = (c: Ctx) => (c.lang === "fr" ? FR : EN);
const slug = (camp: string) => camp.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const ORDER = ["state", "lga", "ward", "facility"];
/** The report's page for one place inside the person's area. */
function placeUrl(c: Ctx, camp: string, p: Place) {
  const up = c.m.places[p.dim]?.[p.value]?.in ?? {}, path = [...ORDER.slice(0, ORDER.indexOf(p.dim)).map((k) => up[k]).filter(Boolean), p.value].map(encodeURIComponent).join("/"), u = readerUrl(slug(camp));
  return u + (u.includes("?") ? "&" : "?") + "place=" + path;
}

// ---- bars against the target -------------------------------------------------------------------------------------
function TargetBars({ c, x, rows, title, own, href }: { c: Ctx; x: ReturnType<typeof lead>; rows: Row[]; title: string; own?: string; href?: (r: Row) => string }) {
  const w = words(c), top = Math.max(1, ...rows.map((r) => r.value ?? 0));
  return <section class="h-bars" aria-label={title}><h2>{title}</h2><div class="h-scale" aria-hidden="true"><span /><span><i style={{ left: `${100 / top}%` }}>{w.target}</i></span><span /></div>
    <ul>{rows.map((r) => { const inn = <><span class="h-name">{r.label}</span><span class="h-track"><i style={{ width: `${Math.max(0, r.value ?? 0) / top * 100}%` }} /><b style={{ left: `${100 / top}%` }} /></span><span class="h-val num">{r.value == null ? w.none : show(c, x, r.value)}</span>{r.band && r.band !== own && <Band c={c} band={r.band} />}</>; return <li key={r.key}>{href ? <a href={href(r)}>{inn}</a> : <div>{inn}</div>}</li>; })}</ul></section>;
}

/** The commonest reasons, for a campaign without cycles. Counts, so never for partners. */
function Reasons({ c, camp }: { c: Ctx; camp: string }) {
  const w = words(c), k = "undelivered", x = measure(c.m, k), at = fitArea(c, k), by = x && byChoices(c, x, at).ok.find((b) => dim(c.m, b.key)?.role === "reason")?.key, r = useAnswer(by ? newAsk(c, k, at, { by, time: "all", compare: "none", campaign: camp }) : null);
  if (!by || r.err) return null; if (!r.a) return <div class="h-hold why" />;
  // Deaths are never listed, and never left over as the difference to the total: they stand with the smaller reasons under "Other reasons".
  const all = r.a.rows.filter((q) => q.value).sort((a, b) => b.value! - a.value!), named = all.filter((q) => q.label !== c.s.none && !/died/i.test(q.key)), few = all.length > 4 || named.length < all.length ? named.slice(0, 3) : named, rest = all.filter((q) => !few.includes(q)).reduce((n, q) => n + q.value!, 0);
  const rows = [...few, ...(rest ? [{ key: "rest", label: w.other, value: rest }] : [])], top = Math.max(0, ...rows.map((q) => q.value!)); if (!top) return null;
  return <section class="h-bars h-reasons" aria-label={w.why}><h2>{w.why}</h2><ul>{rows.map((q) => <li key={q.key}><div><span class="h-name">{q.label}</span><span class="h-track"><i style={{ width: `${q.value! / top * 100}%` }} /></span><span class="h-val num">{show(c, x!, q.value)}</span></div></li>)}</ul></section>;
}

// ---- the map -----------------------------------------------------------------------------------------------------
/** One area for each place, coloured by its status, with its share on it. Only places with a position this person may see. */
function PlaceMap({ c, x, rows, by, camp }: { c: Ctx; x: ReturnType<typeof lead>; rows: Row[]; by: string; camp: string }) {
  const w = words(c), box = useRef<HTMLDivElement>(null), [W, setW] = useState(0), up = ORDER[ORDER.indexOf(by) - 1];
  useLayoutEffect(() => { const e = box.current; if (!e) return; setW(Math.round(e.clientWidth)); const o = new ResizeObserver(() => setW(Math.round(e.clientWidth))); o.observe(e); return () => o.disconnect(); }, []);
  const at = (r: Row) => c.m.places[by]?.[r.key]?.at, list = rows.filter((r) => at(r));
  if (!list.length) return null;
  const kinds = ["LOW", "MODERATE", "HIGH", "NO TARGET", "LOW ACTIVITY", "NOT REPORTED"].filter((b) => list.some((p) => p.band === b)), n = (v: number) => fill(c.s.answer.pct, { n: String(Math.round(v * 100)) }), means: Record<string, string> = { LOW: w.low, MODERATE: w.mid, HIGH: w.high };
  const svg = W > 0 ? areasSvg({ width: W, title: fill(w.places, { x: dLabel(c, dim(c.m, by)!) }), places: list.map((r) => { const v = r.value == null ? w.none : show(c, x, r.value); return { name: r.label, group: c.m.places[by][r.key].in[up], at: at(r), status: r.band, value: v, href: placeUrl(c, camp, { dim: by, value: r.key }), label: fill(w.open, { place: r.label, v }) }; }) }) : "";
  return <figure class="h-map" ref={box as never}><div dangerouslySetInnerHTML={{ __html: svg }} />
    <figcaption>{kinds.length > 0 && <span class="legend">{kinds.map((b) => <span key={b}><Band c={c} band={b} />{means[b] && ` ${fill(means[b], { a: n(limits.low), b: n(limits.high) })}`}</span>)}</span>}</figcaption></figure>;
}

// ---- the places to look at first, the same list and order as on the reading page --------------------------------------
type First = { name: string; level: string; path: string; status: string; share: number | null; shareText: string; note: string; theme: string; where: string; text: string; more: number; who: string; step: string };
type Check = { theme: string; path: string; name: string; text: string; who: string; step: string };
type Looked = { first: First[]; /** False where the place itself is low, silent or falling. */ calm?: boolean; checks?: { name: string; path: string; shareText: string; items: Check[] }[]; start?: { name: string; path: string; note: string } | null };
/** undefined while it is on its way, null when the reading pages have no list for this campaign. */
function useFirst(camp: string) {
  const who = person.value.id, [got, set] = useState<{ who: string; list: Record<string, Looked> } | null>(null);
  useEffect(() => { let on = true; if (person.value.role === "partner") return; fetch(readerUrl("campaigns.json"), { headers: { accept: "application/json" } }).then((r) => r.ok ? r.json() : Promise.reject(r.status)).then((d) => on && set({ who, list: Object.fromEntries((d.campaigns ?? []).filter((x: any) => Array.isArray(x.first)).map((x: any) => [x.name, x])) })).catch(() => on && set({ who, list: {} })); return () => { on = false; }; }, [who]);
  return got?.who === who ? got.list[camp] ?? null : undefined;
}
const reportOf = (camp: string, path: string) => { const u = readerUrl(slug(camp)); return `${u}${u.includes("?") ? "&" : "?"}place=${path.split("/").map(encodeURIComponent).join("/")}`; };
/** "171 still to treat", in the reader's language. */
const noteIn = (c: Ctx, note: string) => { const m = /^([\d,]+) (.*?)(\.|$)/.exec(note); if (c.lang !== "fr" || !m) return note.replace(/\.$/, ""); return `${m[1].replace(/,/g, "\u202f")} ${/treat/.test(m[2]) ? "encore à traiter" : "encore à remettre"}`; };
/** Every check, under its district: the words, and who checks it, are those of the cards above. */
function AllChecks({ c, camp, groups }: { c: Ctx; camp: string; groups: NonNullable<Looked["checks"]> }) {
  const w = words(c); return <div class="h-all">{groups.map((g) => <section class="panel-card" key={g.path}><h3><a href={reportOf(camp, g.path)}>{g.name}</a> <span class="num">{c.lang === "fr" ? g.shareText.replace("%", "\u00a0%") : g.shareText}</span></h3>
    <ul>{g.items.map((x) => <li key={x.theme + x.path}><span class="h-kind">{x.theme}</span><p>{x.path !== g.path && <a href={reportOf(camp, x.path)}>{x.name}</a>}{x.path !== g.path && (c.lang === "fr" ? " : " : ": ")}{x.text}</p><span class="h-by">{fill(w.toCheck, { who: w.by[x.who] ?? x.who.toLowerCase() })}</span></li>)}</ul></section>)}</div>;
}
/** One place: its share beside the share of the person's own area, the reason, and who checks what. The whole card opens the place's report. */
function FirstCard({ f, camp, own, share }: { f: First; camp: string; own: string; share: number | null }) {
  const c = ctx.value!, w = words(c), top = Math.max(1, f.share ?? 0, share ?? 0), pct = (v: number) => fill(c.s.answer.pct, { n: String(Math.round(v * 100)) });
  const row = (name: string, v: number, said: string, mine: boolean) => <span class={"row" + (mine ? " mine" : "")}><span>{name}</span><span class="h-track"><i style={{ width: `${Math.max(0, v) / top * 100}%` }} /><b style={{ left: `${100 / top}%` }} /></span><b class="num">{said}</b></span>;
  return <li><a class="h-card h-first" href={reportOf(camp, f.path)}><span class="h-kind">{f.theme}</span><span class="h-title">{f.name}</span><div class="h-body"><p>{f.where && f.where !== f.name && <b>{fill(w.inside, { place: f.where })} </b>}{f.text}</p><span class="h-two" title={f.note}>{f.share == null ? <span class="row mine"><span>{f.name}</span><b class="gone">{f.shareText}</b></span> : row(f.name, f.share, c.lang === "fr" ? f.shareText.replace("%", "\u00a0%") : f.shareText, true)}{share != null && row(own, share, pct(share), false)}</span></div><p class="h-who"><b>{fill(w.checkBy, { who: w.by[f.who] ?? f.who })}</b> {f.step}</p></a></li>;
}

// ---- the question field ------------------------------------------------------------------------------------------
/** What is typed goes to the AI chat for whoever may use it; for everybody else the nearest question is found by its words, as on Ask. */
const toChat = chat as { canAsk?: () => boolean; askChat?: (q: string) => void };
async function send(c: Ctx, q: string) {
  if (toChat.askChat && !chat.status.value) await chat.loadStatus(); // pressed before it was known whether this person has the chat
  if (toChat.canAsk?.() && toChat.askChat) return toChat.askChat(q);
  const y = c.s.type, r = match(c, q, home.value), some = (l: string[]) => l.slice(0, 5).join(", ");
  const from = [`“${q}”`, r.matched.length && fill(y.found, { words: some(r.matched) }), r.ignored.length && fill(y.ignored, { words: some(r.ignored) }), r.past && y.past, r.cant].filter(Boolean).join(" ");
  if (r.ask) askTurn(r.ask, from); else addTurn(r.report ? { id: uid(), kind: "report", key: r.report } : { id: uid(), kind: "search", q });
}
function AskField({ c, hint, children }: { c: Ctx; hint: string; children: preact.ComponentChildren }) {
  const w = words(c), [q, setQ] = useState("");
  return <section class="panel-card h-ask"><form role="search" onSubmit={(e) => { e.preventDefault(); const t = q.trim(); if (t) { setQ(""); send(c, t); } }}><h2><label for="home-q">{w.ask}</label></h2><div><input id="home-q" type="text" enterkeyhint="send" autocomplete="off" maxLength={2000} placeholder={hint} value={q} onInput={(e) => setQ(e.currentTarget.value)} /><button type="submit">{w.go}</button></div></form>{children}</section>;
}

// ---- one thing to look at ----------------------------------------------------------------------------------------
/** One finding, beside the same number for the person's whole own area. Nobody below national is shown the whole campaign's.
    Where the finding came without its figure, the figure is worked out from the records. */
function Found({ f, sp }: { f: Spot["flags"][number]; sp: Spot }) {
  const c = ctx.value!, area = home.value, k = CHECK[f.f.check], x = k ? measure(c.m, k) : undefined, same = !!area && (area.value === sp.place.value || !isInside(c.m, sp.place, area)), part = (v?: number | null) => v == null ? null : k === "success_rate" ? 1 - v : v, pct = (v: number) => fill(c.s.answer.pct, { n: String(Math.round(v * 100)) });
  const ask = (at: Place | null) => newAsk(c, k, at, { by: "total", time: "all", compare: "none", campaign: sp.campaign }), known = f.p >= 0;
  const all = useAnswer(x && !same && (!area || areaFilter(c.m, x.dims, area)) ? ask(area) : null), one = useAnswer(x && !known && areaFilter(c.m, x.dims, sp.place) ? ask(sp.place) : null), p = known ? f.p : part(one.a?.value), ref = part(all.a?.value);
  if (p == null) return <p>{f.f.check}</p>;
  const row = (name: string, v: number, mine: boolean) => <li class={mine ? "mine" : ""}><span>{name}</span><i style={{ width: `${Math.max(1, v / Math.max(p, ref ?? 0) * 100)}%` }} /><b class="num">{pct(v)}</b></li>;
  return <><p>{fill(c.s.checks[f.f.check] ?? c.s.checks.other, { p: known ? f.pt : pct(p), place: areaLabel(c, sp.place), check: f.f.check }).replace(/\.$/, known ? ` (${big(c, fill(c.s.answer.ofN, { a: f.a, b: f.b }))}).` : ".")}</p>
    {ref != null && <ul class="h-two" aria-label={c.s.answer.compared}>{row(areaLabel(c, sp.place), p, true)}{row(cap(areaLabel(c, area)), ref, false)}</ul>}</>;
}
const levelOf = (c: Ctx, p: Place) => p.dim === "area" ? "ward" : ORDER.includes(p.dim) ? p.dim : "";
/** The role whose own area this is. */
function Who({ c, place }: { c: Ctx; place: Place | null }) {
  const w = words(c), l = place ? levelOf(c, place) : "", me = person.value.role, info = place && c.m.places[place.dim]?.[place.value]?.in, at = l === "facility" ? info?.ward ?? "" : place?.value ?? ""; if (!l || !w.role[l] || !at) return null;
  const mine = home.value?.value === at && me !== "analyst"; return <p class="h-who"><span>{w.who}</span> {mine ? w.you : fill(w.role[l], { p: at })}</p>;
}
const under = (c: Ctx, p: Place | null) => { const i = p && c.m.places[p.dim]?.[p.value]?.in; const l = i ? (p!.dim === "facility" ? [i.ward, i.lga] : p!.dim === "lga" ? [i.state] : [i.lga]) : []; return l.find((v) => v && v !== p!.value && v !== home.value?.value) ?? ""; };

function Four({ ks }: { ks: string[] }) { const c = ctx.value!, w = words(c); return <section class="panel-card h-four"><h2>{w.recorded}</h2><dl>{ks.map((k) => <One key={k} k={k} />)}</dl><a href="#/data">{w.data}</a></section>; }
/** Counted for the person's own area only. */
function One({ k }: { k: string }) {
  const c = ctx.value!, x = measure(c.m, k)!, r = useAnswer(newAsk(c, k, fitArea(c, k), { by: "total", time: "all", compare: "none" }));
  return <div><dt>{mLabel(c, x)}</dt><dd>{r.a ? r.a.value ? <button class="inline" onClick={() => askTurn(newAsk(c, k, fitArea(c, k)))}>{show(c, x, r.a.value)}</button> : "–" : <span class="h-blank" />}</dd></div>;
}
/** The shape of the page while the first figures are on their way. */
export function Waiting() { return <div class="h-wait" role="status" aria-label="…"><div class="panel-card h-lead"><div><i /><i class="big" /><i class="big short" /><i /><i /><i /></div><div><i class="map" /></div></div><div class="h-cards">{[1, 2, 3].map((k) => <div class="panel-card" key={k}><i class="short" /><i /><i /></div>)}</div></div>; }

export function Today() {
  const c = ctx.value!, t = c.s.today, w = words(c), area = home.value, role = person.value.role, camp = campFor(c, area), [rule, setRule] = useState(false), [all, setAll] = useState(false), [post, setPost] = useState(false);
  const main = lead(c, area)!, mainArea = fitArea(c, main.key), dates = timeDates(c, "all", camp), last = c.m.campDates?.[camp]?.[1] ?? c.m.lastRecord, share = hasTarget(main), cyc = main.dims.includes("cycle") && (c.m.cyclesOf[camp]?.length ?? 0) > 1;
  const a1 = useAnswer(cyc ? newAsk(c, main.key, mainArea, { by: "cycle", time: "all" }) : null), a2 = useAnswer(newAsk(c, main.key, mainArea, { by: "total" })), name = areaLabel(c, area);
  // The next smaller places, such as the districts of a state. Without positions (partners) they are bars instead of a map.
  const mine = area ? ORDER.indexOf(levelOf(c, area)) : 0, ok = byChoices(c, main, mainArea).ok.map((b) => b.key), by = ORDER.slice(Math.max(1, mine + 1)).find((k) => ok.includes(k)), a3 = useAnswer(by && share ? newAsk(c, main.key, mainArea, { by, time: "all" }) : null);
  // A status also rests on the number of records, which can be held back from a partner: they get the share and the target only.
  const plain = (l: Row[]) => role === "partner" ? l.map((r) => ({ ...r, band: undefined })) : l;
  const places = a3.a && a3.a.ask.by === by ? plain(a3.a.rows).filter((r) => r.label !== c.s.none && (r.value != null || r.n)) : [], mapped = !!by && places.some((r) => c.m.places[by]?.[r.key]?.at);
  const cy = cyc && a1.a?.ask.by === "cycle" ? plain([...a1.a.rows]).filter((r) => r.value != null).sort((p, q) => p.key.localeCompare(q.key)) : [], [u, z] = [cy[0], cy.at(-1)], mail = inbox.value;
  // Things to look at: the worst first, but another place and another kind of check before a second line about the same.
  const SHOWN = /refus|households missed|without success/i, rank = (f: Flag) => ["High", "Medium", "Low"].indexOf(f.issue_priority), seen = new Set<string>(), took = new Set<string>();
  const flat = spots(c, area).filter((x) => !x.campaign || x.campaign === camp).flatMap((x) => x.flags.map((f) => ({ ...x, flags: [f] }))), lead1 = flat.filter((x) => { const k = x.flags[0].f.check, p = x.place.value; if (took.has(k) || took.has(p)) return false; took.add(k).add(p); return true; }), lead2 = flat.filter((x) => !lead1.includes(x) && !took.has(x.place.value) && took.add(x.place.value)), first = [...lead1, ...lead2], list = [...first, ...flat.filter((x) => !first.includes(x))];
  const also = c.m.issues.filter((f) => !SHOWN.test(f.issue_theme) && issueIn(c, f, area) && (!f.campaign || !camp || f.campaign === camp)).sort((a, b) => rank(a) - rank(b) || (b.cycle ?? "").localeCompare(a.cycle ?? "")).filter((f) => { const k = f.issue_theme + f.issue_place; if (seen.has(k)) return false; seen.add(k); return true; }), other1 = also.filter((f) => !took.has(f.issue_place) && took.add(f.issue_place)), rest = [...other1, ...also.filter((f) => !other1.includes(f))];
  const found = list.length + also.length, got = useFirst(camp), first3 = got && got.first, mine2 = got?.checks, total = mine2 ? mine2.reduce((n, g) => n + g.items.length, 0) : found, one = !!first3?.length, few = !all, cards = few ? list.slice(0, 3) : list, short = few ? rest.slice(0, 3 - cards.length) : rest, checks = role !== "partner" || found > 0;
  const nets = /LLIN|net/i.test(`${c.m.campTypes[camp] ?? ""} ${camp}`);
  // Three questions about three different things. The first card already says whether the target was reached.
  const ABOUT = ["why-not-given", ...(cyc ? ["cycle-drop-off"] : []), role === "supervisor" ? "sync-status" : "stock-gaps", "repeat-refusals", "stock-ledger", "sync-status"];
  const fits = role === "partner" ? [] : ABOUT.map((k) => ({ q: c.m.questions.find((q) => q.report === k)!, r: c.m.reports.find((r) => r.key === k)! })).filter((x) => x.q && x.r && typeFits(c, x.r.campaignTypes, camp) && x.r.availability === "now").slice(0, 3);
  // For a partner only questions about the share of the target: other counts may be held back.
  const own = starters(c, area).filter((a) => role !== "partner" || (hasTarget(measure(c.m, a.measure)!) && !!w.q[a.by])).filter((a, i, l) => role !== "partner" || l.findIndex((b) => b.by === a.by) === i).slice(0, 3), four = role === "partner" ? [] : ["households", "individuals", "tasks", "undelivered", "stock_received", "days_synced"].filter((k) => measure(c.m, k)).slice(0, 4);
  const other = campsOfAll(c, area).find((v) => v !== camp), err = a2.err ?? a1.err ?? a3.err, again = () => { a1.retry(); a2.retry(); a3.retry(); };
  const card = (key: string, kind: string, place: Place | null, called: string, body: preact.ComponentChildren, go: (() => void) | null) => <li key={key}><button class="h-card" disabled={!go} onClick={() => go?.()}><span class="h-kind">{kind}</span><span class="h-title">{called}</span>{under(c, place) && <span class="h-in">{under(c, place)}</span>}<div class="h-body">{body}</div><Who c={c} place={place} /></button></li>;
  return <>
    <section class="panel-card h-lead"><div class="h-say">
      <p class="scope"><b>{camp}</b>, {areaLabel(c, area, true)}, {glue(`${dates || date(c, last)} ${last.slice(0, 4)}`)}{other && <> <button class="g-quiet" onClick={() => (campaign.value = other)}>{fill(t.other, { c: other })}</button></>}</p>
      {err ? <Problem err={err} retry={again} /> : <h1 class={"g-sentence" + (a2.a && (!cyc || a1.a || a1.err) ? "" : " wait")}>{a2.a ? glue(headline(c, a2.a).main) : <span>{c.s.answer.working}</span>}{" "}
        {u && z && u !== z ? glue(fill(u.value! <= z.value! - 0.01 ? t.rose : u.value! >= z.value! + 0.01 ? t.fell : t.flat, { a: show(c, main, u.value), b: show(c, main, z.value), first: u.label.toLowerCase(), last: z.label.toLowerCase() })) : null}</h1>}
      {share && cy.length > 1 && <TargetBars c={c} x={main} rows={cy} title={w.cycles} own={a2.a?.band} />}
      {share && cyc && !a1.a && !a1.err && <div class="h-hold cyc" />}
      {!cyc && role !== "partner" && <Reasons c={c} camp={camp} />}
      <div class="acts"><a class="g-btn g-primary" href={readerUrl(slug(camp))}>{t.seeReport}</a></div></div>
      {by && share && (a3.a || a3.busy) && <div class="h-where">{!a3.a ? <div class="h-hold map" /> : mapped ? <><div class="h-maptop"><h2>{fill(w.places, { x: dLabel(c, dim(c.m, by)!).replace(/ \(.*/, "") })}</h2><span class="fine">{w.mapNote}</span></div><PlaceMap c={c} x={main} rows={places} by={by} camp={camp} /></> : <TargetBars c={c} x={main} rows={places.slice(0, 8)} title={fill(w.places, { x: dLabel(c, dim(c.m, by)!).replace(/ \(.*/, "") })} own={a2.a?.band} href={(r) => placeUrl(c, camp, { dim: by, value: r.key })} />}</div>}
    </section>
    <AskField c={c} hint={role === "partner" ? w.hintPlain : nets ? w.hintNets : w.hint}><ul class="h-tries">{fits.length > 0 ? fits.map(({ q, r }) => <li key={q.ask}><button class="g-quiet" onClick={() => addTurn({ id: uid(), kind: "report", key: r.key })}>{r.key === "why-not-given" ? w.notGiven[+nets] : w.tries[r.key] ?? qText(c, q)}</button></li>) : own.map((a) => <li key={askKey(a)}><button class="g-quiet" onClick={() => askTurn(a)}>{role === "partner" && w.q[a.by] || cap(askTitle(c, a))}</button></li>)}<li><a href="#/ask">{w.askAll}</a></li></ul></AskField>
    {checks ? <section id="attention"><div class="h-head"><h2>{w.first}</h2>{total > 0 && <button class="g-quiet" onClick={() => setRule(true)}>{t.howFlag}</button>}{total > (one || mine2 ? 0 : 3) && <button class="g-quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? w.less : fill(w.all, { n: total })}</button>}</div>
      {first3 === undefined && role !== "partner" ? <div class="h-wait"><div class="h-cards">{[1, 2, 3].map((k) => <div class="panel-card" key={k}><i class="short" /><i /><i /><i /></div>)}</div></div> : one && <ul class="h-cards" data-n={first3!.length}>{first3!.map((f) => <FirstCard key={f.path} f={f} camp={camp} own={cap(areaLabel(c, area))} share={share ? a2.a?.value ?? null : null} />)}</ul>}
      {one && all && <h3 class="h-every">{w.every}</h3>}{all && mine2 && <AllChecks c={c} camp={camp} groups={mine2} />}
      {got && !one && (got.start || (total === 0 && got.calm)) && <p class="panel-card h-calm">{total === 0 && got.calm && w.calm}{got.start && <> {w.start} <a href={reportOf(camp, got.start.path)}>{got.start.name}</a>{fill(w.still, { note: noteIn(c, got.start.note) })}</>}</p>}
      {got || first3 === undefined || (one && !all) ? null : found === 0 ? <p class="panel-card">{fill(t.noFlags, { area: name })}</p> : <ul class="h-cards">{cards.map((sp) => { const f = sp.flags[0], k = CHECK[f.f.check] ?? "success_rate"; return card(sp.place.value + f.f.check, f.f.check, sp.place, areaLabel(c, sp.place), <Found f={f} sp={sp} />, measure(c.m, k) ? () => askTurn(newAsk(c, k, sp.place, { compare: "average", campaign: sp.campaign, by: "total" })) : null); })}
        {short.map((f, i) => { const go = issueAsk(c, f), d = ["facility", "ward", "lga", "state"].find((d) => f[d] && f[d] === f.issue_place); return card("i" + i, f.issue_theme, d ? { dim: d, value: f[d] } : null, f.issue_place, <p>{big(c, cap(f.issue_finding ?? f.issue_next_step ?? "").replace(/^1 distributors/, "1 distributor").replace(/\.$/, ""))}{f.cycle && ` (${f.cycle.toLowerCase()})`}.</p>, go && (() => askTurn(go))); })}</ul>}
      {rule && <Sheet title={t.howFlag} onClose={() => setRule(false)}>{one && <p>{w.rule}</p>}{one && <h3>{w.every}</h3>}<p>{t.flagRule}</p><p>{t.alsoNote}</p><p>{t.planted}</p></Sheet>}</section> : <p class="fine h-none">{t.noChecks}</p>}
    <div class={"h-low" + (mail.length && four.length ? "" : " alone")}>
      {mail.length > 0 && <section class="panel-card mail-list"><h2>{t.inbox}</h2><ul class="rows">{mail.slice(0, post ? 10 : 4).map((x) => <li key={x.id}>{mailPage(x) ? <a class="g-opt" href={mailPage(x)}><span>{mailLine(c, x).name}</span><small>{mailLine(c, x).by}, {date(c, x.at)}</small></a> : <button class="g-opt" onClick={() => addTurn({ id: uid(), kind: "message", msg: x })}><span>{mailLine(c, x).name}</span><small>{mailLine(c, x).by}, {date(c, x.at)}</small></button>}</li>)}</ul>{mail.length > 4 && <button class="g-quiet" aria-expanded={post} onClick={() => setPost(!post)}>{post ? c.s.less : fill(c.s.more, { n: Math.min(mail.length, 10) - 4 })}</button>}</section>}
      {four.length > 0 && <Four ks={four} />}
    </div>
  </>;
}
