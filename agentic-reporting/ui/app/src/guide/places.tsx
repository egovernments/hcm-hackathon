/** @jsxImportSource preact */
import * as chat from "../chat/talk.ts";
import { readerUrl } from "../access.ts";
import { useEffect, useState } from "preact/hooks";
import type { CatSection, Flag, Message, Place, Turn } from "./types.ts";
import { campFor, timeDates, areaFilter, areaLabel, askKey, askShow, askTitle, campsOf, cap, date, dim, followUps, hasTarget, headline, isInside, lead, measure, mLabel, newAsk, scope, vLabel, type Ctx, type Follow } from "./ask.ts";
import { areaOptions, Options, AnswerView, Blank, Problem, SectionView, Sentence, Sheet, useAnswer } from "./parts.tsx";
import { match } from "./match.ts";
import { fill } from "./strings.ts";
import { bridge, setTurn, addTurn, askTurn, ctx, farIn, home, patchTurn, person, s, target, turns, uid } from "./store.ts";

// ---- today -----------------------------------------------------------------------------------------------------
export const CHECK: Record<string, string> = { "Households not visited": "missed_rate", "Visits refused": "refusal_rate", "Visits without success": "success_rate" };
export type Spot = { place: Place; campaign?: string; flags: { f: Flag; p: number; a: string; b: string; pt: string }[] };
export function spots(c: Ctx, area: Place | null): Spot[] {
  const pd = c.m.dims.filter((d) => d.role === "place").sort((a, b) => b.level! - a.level!), cd = c.m.dims.find((d) => d.role === "campaign" && c.m.flags[0]?.[d.key] !== undefined)?.key, out = new Map<string, Spot>();
  for (const f of c.m.flags) { const d = pd.find((d) => f[d.key] && f[d.key] !== "(none)"); if (!d) continue; const place = { dim: d.key, value: f[d.key] }; if (area && !isInside(c.m, place, area)) continue;
    const r = /([\d.]+)% \((\d+) of (\d+)\)/.exec(f.check_reason ?? "") ?? []; const k = `${f[cd ?? ""]}|${place.value}`, sp = out.get(k) ?? { place, campaign: cd && f[cd], flags: [] }; sp.flags.push({ f, p: r[1] ? +r[1] / 100 : -1, a: r[2], b: r[3], pt: fill(c.s.answer.pct, { n: r[1] }) }); out.set(k, sp); }
  return [...out.values()].sort((a, b) => Math.max(...b.flags.map((f) => f.p)) - Math.max(...a.flags.map((f) => f.p)));
}
export const fitArea = (c: Ctx, k?: string) => { const x = k && measure(c.m, k), a = home.value; return x && a && areaFilter(c.m, x.dims, a) ? a : null; };
const issuePlace = (c: Ctx, f: Flag): Place | null => { const d = c.m.dims.filter((d) => d.role === "place" && !d.coded && f[d.key] && c.m.places[d.key]?.[f[d.key]]).sort((a, b) => b.level! - a.level!)[0]; return d ? { dim: d.key, value: f[d.key] } : null; };
export const issueIn = (c: Ctx, f: Flag, area: Place | null) => { if (!area) return true; const p = issuePlace(c, f); return !!p && (isInside(c.m, p, area) || f[area.dim] === area.value); };
/** Which number shows a finding, and how it is best split. */
export function issueAsk(c: Ctx, f: Flag) {
  const t = f.issue_theme.toLowerCase(), p = issuePlace(c, f), key = /sync/.test(t) ? "sync_rate" : /out of stock/.test(t) ? "stock_out_days" : /stock/.test(t) ? "balance_difference" : /duplicate/.test(t) ? "duplicates" : /scan/.test(t) ? "net_scan_rate" : /coverage|activity|target|report/.test(t) ? lead(c, p).key : "", x = measure(c.m, key);
  if (!x || !p || !areaFilter(c.m, x.dims, p)) return null; const cyc = f.cycle && /\d/.test(f.cycle) ? `cycle:${f.cycle}` : /falling/.test(t) ? "all" : undefined;
  return newAsk(c, key, p, { ...(cyc ? { time: cyc } : {}), by: /falling/.test(t) ? "cycle" : /sync/.test(t) ? "distributor" : /stock/.test(t) ? "product" : /duplicate/.test(t) ? "day" : "total" });
}
/** 3902 reads as 3,902. A year stays a year. */
export const big = (c: Ctx, x: string) => x.replace(/(?<![\d.,-])\d{4,}(?![\d-])/g, (d) => /^20[23]\d$/.test(d) ? d : (+d).toLocaleString(c.lang === "fr" ? "fr-FR" : "en-GB"));
/** The report's reading page, from the link in the message: always on this address, wherever the message was written. */
export const mailPage = (x: Message) => /https?:\/\/[^/\s]+(\/r\/[^\s"<>]+)/.exec(x.text)?.[1] ?? (x.report ? readerUrl(x.report) : undefined);
/** One short line for a message: the report's name, without the place everyone here already knows; under it who sent it, or how it came. The message itself has the rest. */
export const mailLine = (c: Ctx, x: Message) => { const by = /^(.+?) shared "/.exec(x.subject)?.[1], own = [areaLabel(c, home.value), areaLabel(c, null)].map((a) => a.toLowerCase()), alarm = /: (\d[\d,]* \S+ went (?:below|above) [^:]+)/.exec(x.subject)?.[1], name = alarm ?? (x.title || x.subject.split(": ")[0]), cut = name.lastIndexOf(", "); return { name: cut > 0 && own.includes(name.slice(cut + 2).toLowerCase()) ? name.slice(0, cut) : name, by: by ?? c.s.today.via[x.channel] ?? x.channel }; };
/** Keeps "31 Aug" and "3 things" on one line. */
export const glue = (x: string) => x.replace(/(\d+%?) (?=\p{L})/gu, "$1\u00a0");
export const campsOfAll = (c: Ctx, area: Place | null) => { const here = area ? campsOf(c.m, area) : [], all = c.m.dims.find((d) => d.key === "campaign")?.values ?? []; return here.length ? all.filter((v) => here.includes(v)) : all; };
/** For whom no report is ready, such as a partner: a few questions their own data can answer. */
export const starters = (c: Ctx, area: Place | null) => { const out = new Map<string, ReturnType<typeof newAsk>>();
  for (const [m, by] of [["target_achievement", "lga"], ["target_achievement", "cycle"], ["treated", "cycle"], ["net_coverage", "lga"], ["treated", "lga"], ["not_treated", "lga"]]) { const x = measure(c.m, m); if (!x || !x.dims.includes(by)) continue; const a = newAsk(c, m, fitArea(c, m), { by, time: "all" }); if (a.by === by) out.set(askKey(a), a); }
  return [...out.values()].slice(0, 4); };
/** What a partner is offered, on Home and in Ask: only the share of the target, because other counts may be held back. */
export const partnerAsks = (c: Ctx, area: Place | null) => starters(c, area).filter((a) => c.s.askTop.forPartner[a.by] && hasTarget(measure(c.m, a.measure)!)).filter((a, i, l) => l.findIndex((b) => b.by === a.by) === i);
// ---- the conversation --------------------------------------------------------------------------------------------
function AskTurnView({ t, last }: { t: Extract<Turn, { kind: "ask" }>; last: boolean }) {
  const c = ctx.value!, r = useAnswer(t.ask), [open, setOpen] = useState(last); useEffect(() => setOpen(last), [last]);
  const add = () => bridge.add([{ id: uid(), title: askTitle(c, { ...t.ask, area: null, campaign: undefined, time: t.ask.time }).replace(`, ${areaLabel(c, null)}`, "").replace(/, [^,]*$/, (z) => t.ask.time === "all" ? "" : z), note: "", show: t.view === "map" ? "bar" : askShow(t.ask) === "table" && t.view !== "table" && (r.a?.rows.length ?? 99) <= 12 ? "bar" : askShow(t.ask), query: r.a!.plan.main, ask: t.ask }], areaLabel(c, t.ask.area), t.ask.campaign ?? campFor(c, t.ask.area), t.ask.area);
  if (!open) return <article id={"turn-" + t.id} class="turn shut"><button class="g-opt" aria-expanded={false} onClick={() => setOpen(true)}><span>{askTitle(c, t.ask)}</span><small>{r.a ? headline(c, r.a).main : c.s.earlier}</small></button></article>;
  const tap = (f: Follow) => f.kind === "map" ? patchTurn(t.id, { view: "map" }) : f.kind === "report" ? addTurn({ id: uid(), kind: "report", key: f.key }) : askTurn(f.ask);
  // The map has its own tab above the chart, so it isn't offered twice.
  // Four at most: three questions, and the full report when there is one.
  const all = r.a ? followUps(c, r.a).filter((f) => f.kind !== "map") : [], rep = all.filter((f) => f.kind === "report").slice(0, 1), next = [...all.filter((f) => f.kind !== "report").slice(0, 4 - rep.length), ...rep];
  return <article id={"turn-" + t.id} class="turn">
    <div class="door">{t.from && <p class="heard">{t.from}</p>}
      <Sentence ask={t.ask} onChange={(ask, changed) => { if (askKey(ask) !== askKey(t.ask)) patchTurn(t.id, { ask, past: [...t.past.slice(-9), t.ask], changed, from: undefined }); }} />
      <div class="door-foot"><p>{t.changed?.length ? fill(c.s.changed, { list: t.changed.map((k) => c.s.slots[k as "by"].replace(/\s*\?$/, "").toLowerCase()).join(", ") }) : `${c.s.askTop.or}. ${c.s.tapHint}`}</p>{t.past.length > 0 && <button class="chalk" onClick={() => patchTurn(t.id, { ask: t.past.at(-1)!, past: t.past.slice(0, -1), changed: undefined })}>{c.s.rep.undo}</button>}</div></div>
    {r.err ? <Problem err={r.err} retry={r.retry} /> : r.a ? <><AnswerView r={r.a} view={t.view} setView={(view) => patchTurn(t.id, { view })} busy={r.busy} />
      <div class="follow"><h2>{c.s.follow.title}</h2><ul class="next">{next.map((f) => <li key={f.label}><button class="g-opt" onClick={() => tap(f)}>{f.label}</button></li>)}</ul>
        <button class="add-to" disabled={r.busy || r.a.value == null} onClick={add}>{c.s.follow.add}</button>{target.value && <p class="fine into">{fill(c.s.follow.into, { x: target.value })} <button class="inline" onClick={() => bridge.fresh()}>{c.s.follow.fresh}</button></p>}</div></> : <Waiting />}
  </article>;
}
/** The outline of the answer that is coming, so nothing jumps when it does. */
const Waiting = () => <div class="answer waiting" role="status"><span class="visually-hidden">{s.value.answer.working}</span>{[60, 40, 100, 100, 100, 100].map((w, i) => <i key={i} style={{ width: w + "%" }} />)}</div>;
/** Leaves out parts about a campaign that doesn't run here, and splits into places as big as the person's own. */
function fits(c: Ctx, x: CatSection, area: Place | null) {
  if (!area) return true; const d = x.query.dimension && dim(c.m, x.query.dimension); if (d && d.role === "place" && d.level! <= dim(c.m, area.dim)!.level!) return false;
  return true;
}
export const typeFits = (c: Ctx, types: string[] | undefined, camp: string) => !types?.length || !camp || !c.m.campTypes?.[camp] || types.includes(c.m.campTypes[camp]);
function ReportTurn({ t }: { t: Extract<Turn, { kind: "report" }> }) {
  const c = ctx.value!, r = c.m.reports.find((x) => x.key === t.key), area = t.area === undefined ? home.value : t.area, camps = campsOfAll(c, area).filter((v) => !r || typeFits(c, r.campaignTypes, v)), camp = t.campaign && camps.includes(t.campaign) ? t.campaign : camps.includes(campFor(c, area)) ? campFor(c, area) : camps[0] ?? "", [open, setOpen] = useState<"" | "area" | "campaign">(""); if (!r) return null;
  const live = r.sections.filter((x) => x.query?.kind && x.availability !== "needs-hackathon-data" && typeFits(c, x.campaignTypes, camp) && fits(c, x, area)), gone = r.sections.filter((x) => !x.query?.kind && x.show !== "text"), parts = live.map((x) => ({ x, ...scope(c, x, area, camp) })).filter((p) => p.scoped || !home.value), kpis = parts.filter((p) => p.x.show === "kpi"), rest = parts.filter((p) => p.x.show !== "kpi");
  const add = () => bridge.template(r.key, area, camp);
  const campOf = (x: CatSection) => { const v = x.query.filters?.find((f) => /campaign/.test(f.dimension))?.value; return v ? `, ${vLabel(c, "campaign", String(v))}` : ""; };
  const wide = <span class="fine">{cap(c.s.allAreas)}</span>;
  return <article id={"turn-" + t.id} class="turn"><div class="door"><p class="g-sentence">{r.answers} {fill(c.s.all.borrow, { title: r.title }).split(/(\{\w+\})/).map((x) => x === "{area}" ? <Blank key="a" slot="area" onTap={() => setOpen("area")}>{areaLabel(c, area, true)}</Blank> : x === "{campaign}" ? camps.length > 1 ? <Blank key="c" slot="campaign" onTap={() => setOpen("campaign")}>{camp}</Blank> : camp : x)}</p><div class="door-foot"><p>{c.s.tapHint}</p></div></div>
    {open === "area" && <Sheet title={c.s.slots.area} onClose={() => setOpen("")}>{(() => { const { opts } = areaOptions(c, (p) => campsOfAll(c, p).some((v) => typeFits(c, r.campaignTypes, v))); return <Options value={area ? `${area.dim}=${area.value}` : "*"} groups={Object.fromEntries(opts.map((o) => [o.group, o.group]))} opts={opts} pick={(k) => { setOpen(""); const i = k.indexOf("="); setTurn(t.id, { area: k === "*" ? null : { dim: k.slice(0, i), value: k.slice(i + 1) } }); }} />; })()}</Sheet>}
    {open === "campaign" && <Sheet title={c.s.slots.campaign} onClose={() => setOpen("")}><Options value={camp} opts={camps.map((v) => ({ key: v, label: v, note: timeDates(c, "all", v), group: "" }))} pick={(k) => { setOpen(""); setTurn(t.id, { campaign: k }); }} blocked={[{ label: c.s.bothAtOnce, why: c.s.bothWhy }]} /></Sheet>}
    <div class="answer">{kpis.length > 0 && <dl class="figures">{kpis.map((p, i) => <div key={i}><dt>{p.x.title} {!p.scoped && wide}</dt><dd><SectionView sec={{ query: p.query, show: "kpi" }} /></dd></div>)}</dl>}
      {rest.map((p, i) => <section key={i} class="part"><h3>{p.x.title}{rest.filter((q) => q.x.title === p.x.title).length > 1 && campOf(p.x)}</h3>{!p.scoped && <p class="fine">{c.s.answer.wholeArea}</p>}<SectionView sec={{ query: p.query, show: p.x.show }} compact /></section>)}
      {!parts.length && <p>{c.s.answer.none}</p>}
      {gone.length > 0 && <section class="part later"><h3>{c.s.all.later}</h3><ul>{gone.map((x) => <li key={x.title}>{x.title}{x.needs && <small>{fill(c.s.all.needs, { x: x.needs })}</small>}</li>)}</ul></section>}</div>
    <div class="follow"><button class="g-primary" disabled={!parts.length} onClick={add}>{c.s.follow.addAll}</button><h2>{c.s.follow.title}</h2><div class="chips">{[...new Set(live.map((x) => x.query.measure).filter(Boolean))].slice(0, 5).map((k) => { const x = measure(c.m, k!); return x && <button key={k} onClick={() => askTurn(newAsk(c, k!, area && areaFilter(c.m, x.dims, area) ? area : null, { campaign: camp }))}>{mLabel(c, x)}</button>; })}</div></div>
  </article>;
}
/** A message this role would have received. It opens in the same thread as a question. */
function MessageTurn({ t }: { t: Extract<Turn, { kind: "message" }> }) {
  const c = ctx.value!, x: Message = t.msg; return <article id={"turn-" + t.id} class="turn mail"><p class="fine"><span class="tag" data-tag="simulated">{c.s.simulated}</span> {c.s.today.via[x.channel] ?? x.channel}, {date(c, x.at, true)}. {x.simulated ? c.s.rep.simNote : c.s.rep.sendNote}</p><h2>{x.subject}</h2><p class="mail-body">{x.text.split("\n").filter((l) => !/https?:\/\//.test(l)).join("\n").replace(/\n{3,}/g, "\n\n")}</p>{mailPage(x) ? <a class="g-btn g-primary" href={mailPage(x)}>{c.s.rep.openRep}</a> : x.report && <button class="g-primary" onClick={() => bridge.open(x.report!)}>{c.s.rep.openRep}</button>}</article>;
}
function SearchTurn({ t }: { t: Extract<Turn, { kind: "search" }> }) {
  const c = ctx.value!, r = match(c, t.q, home.value, undefined, t.far), y = c.s.type;
  return <article id={"turn-" + t.id} class="turn search"><div class="answer"><p class="g-lead">{r.unsure ?? (r.later ? fill(y.later, { x: r.later }) : fill(y.none, { q: t.q }))}</p>{!r.unsure && <p>{y.nearest}</p>}<div class="near">{r.others.map((o) => <button key={o.label} onClick={() => o.kind === "ask" ? askTurn(o.ask) : addTurn({ id: uid(), kind: "report", key: o.key })}>{o.label}</button>)}</div><p><a href="#/data">{c.s.tabs.all}</a></p></div></article>;
}
/* The chat panel answers whoever may use it; for everybody else the same field looks for the nearest question by its words. */
const ai = () => !!(chat as { canAsk?: () => boolean }).canAsk?.(), toChat = (q: string) => (chat as { askChat?: (q: string) => void }).askChat?.(q);
function Composer() {
  const c = ctx.value!, y = c.s.type, a = c.s.askTop, on = ai(), [q, setQ] = useState("");
  const send = async (e: Event) => { e.preventDefault(); const t = q.trim(); if (!t) return; if (ai()) { setQ(""); return toChat(t); } setQ(""); const far = await farIn(c.m, t), r = match(c, t, home.value, undefined, far); (document.activeElement as HTMLElement | null)?.blur();
    const from = `“${t}” ${r.matched.length ? fill(y.found, { words: r.matched.slice(0, 5).join(", ") }) : ""}${r.ignored.length ? ` ${fill(y.ignored, { words: r.ignored.slice(0, 5).join(", ") })}` : ""}${r.past ? ` ${y.past}` : ""}${r.cant ? ` ${r.cant}` : ""}`;
    if (r.ask) askTurn(r.ask, from); else if (r.report) addTurn({ id: uid(), kind: "report", key: r.report }); else addTurn({ id: uid(), kind: "search", q: t, far }); };
  return <form class="composer" role="search" onSubmit={send}><h1><label for="q">{on ? a.title : y.label}</label></h1><div><input id="q" type="text" enterkeyhint={on ? "send" : "search"} autocomplete="off" maxLength={2000} placeholder={on ? person.value.role === "partner" ? a.forPartner.hint : a.placeholder : y.placeholder} aria-describedby="q-note" value={q} onInput={(e) => setQ(e.currentTarget.value)} /><button type="submit" class="g-primary">{on ? a.go : y.go}</button></div>{on && <div class="tries" role="group" aria-label={a.examples}>{person.value.role === "partner" ? partnerAsks(c, home.value).map((x) => <button key={x.by} type="button" onClick={() => askTurn(x)}>{a.forPartner[x.by]}</button>) : a.tries.map((t) => <button key={t} type="button" onClick={() => toChat(t)}>{t}</button>)}</div>}<p id="q-note">{on ? a.note : y.note} <a href="#/data">{c.s.today.orData}</a></p></form>;
}
export function Ask() {
  const c = ctx.value!; useEffect(() => { if (!turns.value.length) { const k = lead(c, home.value).key; turns.value = [{ id: uid(), kind: "ask", ask: newAsk(c, k, fitArea(c, k)), past: [] }]; } }, []);
  const l = [...turns.value].reverse(), one = (t: Turn, now: boolean) => t.kind === "ask" ? <AskTurnView key={t.id} t={t} last={now} /> : t.kind === "report" ? <ReportTurn key={t.id} t={t} /> : t.kind === "message" ? <MessageTurn key={t.id} t={t} /> : <SearchTurn key={t.id} t={t} />;
  return <><Composer /><div class="thread">{l.slice(0, 1).map((t) => one(t, true))}{l.length > 1 && <><h2 class="earlier">{c.s.askTop.earlier}</h2>{l.slice(1).map((t) => one(t, false))}</>}</div></>;
}
