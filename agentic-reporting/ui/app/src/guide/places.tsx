/** @jsxImportSource preact */
import { readerUrl } from "../access.ts";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { CatReport, CatSection, Flag, Message, Place, Turn } from "./types.ts";
import { campFor, example, timeDates, areaFilter, areaLabel, askKey, askShow, askTitle, campsOf, cap, date, dim, dLabel, followUps, headline, isInside, liveMeasures, lead, measure, mLabel, mPlain, newAsk, qText, scope, show, vLabel, type Ctx, type Follow } from "./ask.ts";
import { areaOptions, Options, AnswerView, Blank, Problem, SectionView, Sentence, Sheet, sortTopics, useAnswer } from "./parts.tsx";
import { match } from "./match.ts";
import { fill } from "./strings.ts";
import { bridge, campaign, inbox, setTurn, addTurn, askTurn, ctx, go, home, model, patchTurn, person, ready, s, target, turns, uid } from "./store.ts";

// ---- today -----------------------------------------------------------------------------------------------------
const CHECK: Record<string, string> = { "Households not visited": "missed_rate", "Visits refused": "refusal_rate", "Visits without success": "success_rate" };
type Spot = { place: Place; campaign?: string; flags: { f: Flag; p: number; a: string; b: string; pt: string }[] };
function spots(c: Ctx, area: Place | null): Spot[] {
  const pd = c.m.dims.filter((d) => d.role === "place").sort((a, b) => b.level! - a.level!), cd = c.m.dims.find((d) => d.role === "campaign" && c.m.flags[0]?.[d.key] !== undefined)?.key, out = new Map<string, Spot>();
  for (const f of c.m.flags) { const d = pd.find((d) => f[d.key] && f[d.key] !== "(none)"); if (!d) continue; const place = { dim: d.key, value: f[d.key] }; if (area && !isInside(c.m, place, area)) continue;
    const r = /([\d.]+)% \((\d+) of (\d+)\)/.exec(f.check_reason ?? "") ?? []; const k = `${f[cd ?? ""]}|${place.value}`, sp = out.get(k) ?? { place, campaign: cd && f[cd], flags: [] }; sp.flags.push({ f, p: r[1] ? +r[1] / 100 : -1, a: r[2], b: r[3], pt: fill(c.s.answer.pct, { n: r[1] }) }); out.set(k, sp); }
  return [...out.values()].sort((a, b) => Math.max(...b.flags.map((f) => f.p)) - Math.max(...a.flags.map((f) => f.p)));
}
/** One finding, beside the same number for the person's whole own area. Nobody below national is shown the whole campaign's.
    Where the finding came without its figure, the figure is worked out from the records. */
function Found({ f, sp }: { f: Spot["flags"][number]; sp: Spot }) {
  const c = ctx.value!, area = home.value, k = CHECK[f.f.check], x = k ? measure(c.m, k) : undefined, same = !!area && (area.value === sp.place.value || !isInside(c.m, sp.place, area)), part = (v?: number | null) => v == null ? null : k === "success_rate" ? 1 - v : v, pct = (v: number) => fill(c.s.answer.pct, { n: String(Math.round(v * 100)) });
  const ask = (at: Place | null) => newAsk(c, k, at, { by: "total", time: "all", compare: "none", campaign: sp.campaign }), known = f.p >= 0;
  const all = useAnswer(x && !same && (!area || areaFilter(c.m, x.dims, area)) ? ask(area) : null), one = useAnswer(x && !known && areaFilter(c.m, x.dims, sp.place) ? ask(sp.place) : null), p = known ? f.p : part(one.a?.value), ref = part(all.a?.value);
  if (p == null) return <div class="flag"><p>{f.f.check}</p></div>;
  return <div class="flag"><p>{fill(c.s.checks[f.f.check] ?? c.s.checks.other, { p: known ? f.pt : pct(p), place: areaLabel(c, sp.place), check: f.f.check })}{known && <> <span class="fine">({fill(c.s.answer.ofN, { a: f.a, b: f.b })})</span></>}{ref != null && <> {fill(area ? c.s.today.inAll : c.s.today.acrossAll, { a: areaLabel(c, area), c: pct(ref) })}</>}</p>
    <div class="g-two" aria-hidden="true"><i style={{ width: `${p * 100}%` }} />{ref != null && <i style={{ width: `${ref * 100}%` }} />}</div></div>;
}
const fitArea = (c: Ctx, k?: string) => { const x = k && measure(c.m, k), a = home.value; return x && a && areaFilter(c.m, x.dims, a) ? a : null; };
const issuePlace = (c: Ctx, f: Flag): Place | null => { const d = c.m.dims.filter((d) => d.role === "place" && !d.coded && f[d.key] && c.m.places[d.key]?.[f[d.key]]).sort((a, b) => b.level! - a.level!)[0]; return d ? { dim: d.key, value: f[d.key] } : null; };
const issueIn = (c: Ctx, f: Flag, area: Place | null) => { if (!area) return true; const p = issuePlace(c, f); return !!p && (isInside(c.m, p, area) || f[area.dim] === area.value); };
/** Which number shows a finding, and how it is best split. */
function issueAsk(c: Ctx, f: Flag) {
  const t = f.issue_theme.toLowerCase(), p = issuePlace(c, f), key = /sync/.test(t) ? "sync_rate" : /out of stock/.test(t) ? "stock_out_days" : /stock/.test(t) ? "balance_difference" : /duplicate/.test(t) ? "duplicates" : /scan/.test(t) ? "net_scan_rate" : /coverage|activity|target|report/.test(t) ? lead(c, p).key : "", x = measure(c.m, key);
  if (!x || !p || !areaFilter(c.m, x.dims, p)) return null; const cyc = f.cycle && /\d/.test(f.cycle) ? `cycle:${f.cycle}` : /falling/.test(t) ? "all" : undefined;
  return newAsk(c, key, p, { ...(cyc ? { time: cyc } : {}), by: /falling/.test(t) ? "cycle" : /sync/.test(t) ? "distributor" : /stock/.test(t) ? "product" : /duplicate/.test(t) ? "day" : "total" });
}
/** Counted for the person's own area only. */
function HaveOne({ k }: { k: string }) {
  const c = ctx.value!, x = measure(c.m, k)!, r = useAnswer(newAsk(c, k, fitArea(c, k), { by: "total", time: "all", compare: "none" }));
  return r.a && r.a.value ? <span><button class="inline" onClick={() => askTurn(newAsk(c, k, fitArea(c, k)))}><b>{show(c, x, r.a.value)}</b> {mLabel(c, x).toLowerCase()}</button></span> : null;
}
function Have() {
  const c = ctx.value!, camp = campFor(c, home.value), ks = ["households", "individuals", "tasks", "undelivered", "stock_received", "days_synced", "side_effects", "referrals"].filter((k) => { const x = measure(c.m, k); return x && example(x, camp); });
  return <section class="panel-card have"><h2>{fill(c.s.today.have, { a: areaLabel(c, home.value) })}</h2><p class="have-list">{ks.map((k) => <HaveOne key={k} k={k} />)} <a href="#/data">{c.s.tabs.all}</a></p></section>;
}
/** Keeps "31 Aug" and "3 things" on one line. */
const glue = (x: string) => x.replace(/(\d+%?) (?=\p{L})/gu, "$1\u00a0");
/** A sentence with one figure in it to tap. */
const Fig = ({ text, v, onTap }: { text: string; v: string; onTap: () => void }) => { const i = text.lastIndexOf(v); return i < 0 ? <Blank onTap={onTap}>{text}</Blank> : <>{text.slice(0, i)}<Blank onTap={onTap}>{glue(v)}</Blank>{text.slice(i + v.length)}</>; };
const campsOfAll = (c: Ctx, area: Place | null) => { const here = area ? campsOf(c.m, area) : [], all = c.m.dims.find((d) => d.key === "campaign")?.values ?? []; return here.length ? all.filter((v) => here.includes(v)) : all; };
/** For whom no report is ready, such as a partner: a few questions their own data can answer. */
const starters = (c: Ctx, area: Place | null) => { const out = new Map<string, ReturnType<typeof newAsk>>();
  for (const [m, by] of [["target_achievement", "lga"], ["target_achievement", "cycle"], ["treated", "cycle"], ["net_coverage", "lga"], ["treated", "lga"], ["not_treated", "lga"]]) { const x = measure(c.m, m); if (!x || !x.dims.includes(by)) continue; const a = newAsk(c, m, fitArea(c, m), { by, time: "all" }); if (a.by === by) out.set(askKey(a), a); }
  return [...out.values()].slice(0, 4); };
export function Today() {
  const c = ctx.value!, t = c.s.today, area = home.value, list = spots(c, area).filter((x) => !x.campaign || x.campaign === campFor(c, area)), [rule, setRule] = useState(false), [all, setAll] = useState(false);
  const main = lead(c, area), visits = measure(c.m, "tasks");
  const canArea = (k?: string) => fitArea(c, k);
  const camp = campFor(c, area), dates = timeDates(c, "all", camp), last = c.m.campDates?.[camp]?.[1] ?? c.m.lastRecord, cyc = main?.dims.includes("cycle") && (c.m.cyclesOf[camp]?.length ?? 0) > 1;
  const a1 = useAnswer(cyc ? newAsk(c, main!.key, canArea(main!.key), { by: "cycle", time: "all" }) : visits ? newAsk(c, "tasks", canArea("tasks"), { by: "total", time: "all", compare: "none" }) : null), a2 = useAnswer(main ? newAsk(c, main.key, canArea(main.key), { by: "total" }) : null);
  const name = areaLabel(c, area), cy = cyc && a1.a?.ask.by === "cycle" ? [...a1.a.rows].filter((r) => r.value != null).sort((p, q) => p.key.localeCompare(q.key)) : [], [w, z] = [cy[0], cy.at(-1)], mail = inbox.value;
  const role = person.value.role, SHOWN = /refus|households missed|without success/i, rank = (f: Flag) => ["High", "Medium", "Low"].indexOf(f.issue_priority), seen = new Set<string>();
  const also = c.m.issues.filter((f) => !SHOWN.test(f.issue_theme) && issueIn(c, f, area) && (!f.campaign || !camp || f.campaign === camp)).sort((a, b) => rank(a) - rank(b) || (b.cycle ?? "").localeCompare(a.cycle ?? "")).filter((f) => { const k = f.issue_theme + f.issue_place; if (seen.has(k)) return false; seen.add(k); return true; }), [allAlso, setAllAlso] = useState(false);
  const found = list.length + also.length;
  const qs = c.m.questions.map((q) => ({ q, r: c.m.reports.find((r) => r.key === q.report)! })).filter((x) => x.r && !(role === "partner" && /partners/i.test(x.q.ask)) && typeFits(c, x.r.campaignTypes, camp) && !(/cycle/.test(x.r.key) && (c.m.cyclesOf[camp]?.length ?? 0) < 2) && x.r.availability === "now"), part = c.m.questions.map((q) => ({ q, r: c.m.reports.find((r) => r.key === q.report)! })).filter((x) => x.r && !(role === "partner" && /partners/i.test(x.q.ask)) && typeFits(c, x.r.campaignTypes, camp) && !(/cycle/.test(x.r.key) && (c.m.cyclesOf[camp]?.length ?? 0) < 2) && x.r.availability !== "now" && (x.r.sectionsNow ?? 0) > 1);
  const forMe = [...qs, ...part].sort((x, y) => +y.r.for.includes(role) - +x.r.for.includes(role)).slice(0, 6), cards = all ? list : list.slice(0, 3);
  return <>
    <section class="door panel-card"><h1 class="visually-hidden">{t.title}</h1>
      <p class="about not-phone">{t.about}</p>
      <p class="scope"><b>{camp}</b>, {areaLabel(c, area, true)}. {glue(fill(t.ran, { dates: dates || date(c, last), year: last.slice(0, 4), last: date(c, last) }))}{campsOfAll(c, area).length > 1 && <> <button class="chalk" onClick={() => (campaign.value = campsOfAll(c, area).find((v) => v !== camp)!)}>{fill(t.other, { c: campsOfAll(c, area).find((v) => v !== camp)! })}</button></>}</p>
      {a2.err ? <Problem err={a2.err} retry={() => { a1.retry(); a2.retry(); }} /> : a1.err ? <Problem err={a1.err} retry={() => { a1.retry(); a2.retry(); }} /> : <p class="g-sentence">
        {main && a2.a ? <Fig text={headline(c, a2.a).main} v={show(c, main, a2.a.value)} onTap={() => askTurn(newAsk(c, main.key, canArea(main.key)))} /> : <span>{c.s.answer.working}</span>}{" "}
        {w && z && w !== z ? <Fig text={fill(w.value! <= z.value! - 0.01 ? t.rose : w.value! >= z.value! + 0.01 ? t.fell : t.flat, { a: show(c, main, w.value), b: show(c, main, z.value), first: w.label.toLowerCase(), last: z.label.toLowerCase() })} v={show(c, main, z.value)} onTap={() => askTurn(a1.a!.ask)} /> : a1.a && !cyc && a1.a.value ? <Fig text={fill(t.visitsAll, { n: show(c, visits, a1.a.value) })} v={show(c, visits, a1.a.value)} onTap={() => askTurn(newAsk(c, "tasks", canArea("tasks"), { by: "day" }))} /> : null}{" "}
        {found > 0 && (!main || a2.a) && <Fig text={found === 1 ? t.flags1 : fill(t.flagsN, { n: found })} v={fill(found === 1 ? t.thing : t.things, { n: found })} onTap={() => document.getElementById("attention")?.scrollIntoView({ behavior: "smooth" })} />}</p>}
      <div class="acts"><a class="g-btn g-primary" href={readerUrl(camp.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}>{t.seeReport}</a><button class="g-quiet not-phone" onClick={() => (turns.value.length ? go("ask") : askTurn(newAsk(c, main?.key ?? "tasks", canArea(main?.key))))}>{t.yourOwn}</button><button class="g-quiet not-phone" onClick={() => go("reports")}>{t.toReports}</button><a class="g-quiet-link" href={readerUrl("campaigns")}>{t.completed}</a></div>
    </section>
    <div class="cols-2"><div>
    <section class="panel-card" id="attention"><h2>{t.attention}</h2>
      {found === 0 ? <p>{role === "partner" ? t.noChecks : fill(t.noFlags, { area: name })}</p> : <>{list.length > 0 && <ul class="spots">{cards.map((sp) => <li key={sp.place.value + sp.campaign}><h3>{areaLabel(c, sp.place, true)}</h3>{sp.campaign && <p class="fine">{vLabel(c, "campaign", sp.campaign)}</p>}
        {sp.flags.map((f) => <Found key={f.f.check} f={f} sp={sp} />)}
        <button onClick={() => { const k = CHECK[sp.flags[0].f.check] ?? "success_rate"; if (measure(c.m, k)) askTurn(newAsk(c, k, sp.place, { compare: "average", campaign: sp.campaign, by: "total" })); }}>{t.see}</button></li>)}</ul>}</>}
      {list.length > 3 && <button class="g-quiet" onClick={() => setAll(!all)}>{all ? c.s.less : fill(c.s.more, { n: list.length - 3 })}</button>}
      {also.length > 0 && <ul class="rows found-list">{(allAlso ? also : also.slice(0, 4)).map((f, i) => { const go = issueAsk(c, f); return <li key={i}><button class="g-opt" disabled={!go} onClick={() => go && askTurn(go)}><span>{f.issue_theme}, {f.issue_place}</span><small>{(f.issue_finding ?? f.issue_next_step ?? "").replace(/^1 distributors/, "1 distributor")}{f.cycle && ` (${f.cycle.toLowerCase()})`}</small></button></li>; })}</ul>}{also.length > 4 && <button class="g-quiet" onClick={() => setAllAlso(!allAlso)}>{allAlso ? c.s.less : fill(c.s.more, { n: also.length - 4 })}</button>}
      {role !== "partner" && <button class="g-quiet" onClick={() => setRule(true)}>{t.howFlag}</button>}{rule && <Sheet title={t.howFlag} onClose={() => setRule(false)}><p>{t.flagRule}</p><p>{t.alsoNote}</p><p>{t.planted}</p></Sheet>}
    </section>
    {forMe.length > 0 && <section class="panel-card" id="people"><h2>{t.people}</h2><ul class="rows">{forMe.map(({ q, r }) => <li key={q.ask}><button class="g-opt" onClick={() => addTurn({ id: uid(), kind: "report", key: r.key })}><span>{qText(c, q)}</span><small>{r.title}{r.availability !== "now" && `. ${fill(c.s.all.parts, { a: r.sectionsNow!, b: r.sectionsTotal! })}`}</small></button></li>)}</ul></section>}
    {!forMe.length && <section class="panel-card" id="people"><h2>{t.people}</h2><ul class="rows">{starters(c, area).map((a) => <li key={askKey(a)}><button class="g-opt" onClick={() => askTurn(a)}><span>{cap(askTitle(c, a))}</span></button></li>)}</ul></section>}
    </div><div>
    {mail.length > 0 && <section class="panel-card mail-list"><h2>{t.inbox} <span class="tag" data-tag="simulated">{c.s.simulated}</span></h2><ul class="rows">{mail.slice(0, 3).map((x) => <li key={x.id}><button class="g-opt" onClick={() => addTurn({ id: uid(), kind: "message", msg: x })}><span>{x.subject}</span><small>{t.via[x.channel] ?? x.channel}, {date(c, x.at)}</small></button></li>)}</ul></section>}
    {(!main || a2.a || a2.err) && (a1.a || a1.err) && <Have />}</div></div>
  </>;
}

// ---- the conversation --------------------------------------------------------------------------------------------
function AskTurnView({ t, last }: { t: Extract<Turn, { kind: "ask" }>; last: boolean }) {
  const c = ctx.value!, r = useAnswer(t.ask), [open, setOpen] = useState(last); useEffect(() => setOpen(last), [last]);
  const add = () => bridge.add([{ id: uid(), title: askTitle(c, { ...t.ask, area: null, campaign: undefined, time: t.ask.time }).replace(`, ${areaLabel(c, null)}`, "").replace(/, [^,]*$/, (z) => t.ask.time === "all" ? "" : z), note: "", show: t.view === "map" ? "bar" : askShow(t.ask) === "table" && t.view !== "table" && (r.a?.rows.length ?? 99) <= 12 ? "bar" : askShow(t.ask), query: r.a!.plan.main, ask: t.ask }], areaLabel(c, t.ask.area), t.ask.campaign ?? campFor(c, t.ask.area), t.ask.area);
  if (!open) return <article id={"turn-" + t.id} class="turn shut"><button class="g-opt" aria-expanded={false} onClick={() => setOpen(true)}><span>{askTitle(c, t.ask)}</span><small>{r.a ? headline(c, r.a).main : c.s.earlier}</small></button></article>;
  const tap = (f: Follow) => f.kind === "map" ? patchTurn(t.id, { view: "map" }) : f.kind === "report" ? addTurn({ id: uid(), kind: "report", key: f.key }) : askTurn(f.ask);
  return <article id={"turn-" + t.id} class="turn">
    <div class="door">{t.from && <p class="heard">{t.from}</p>}
      <Sentence ask={t.ask} onChange={(ask, changed) => { if (askKey(ask) !== askKey(t.ask)) patchTurn(t.id, { ask, past: [...t.past.slice(-9), t.ask], changed, from: undefined }); }} />
      <div class="door-foot"><p>{t.changed?.length ? fill(c.s.changed, { list: t.changed.map((k) => c.s.slots[k as "by"].replace(/\s*\?$/, "").toLowerCase()).join(", ") }) : c.s.tapHint}</p>{t.past.length > 0 && <button class="chalk" onClick={() => patchTurn(t.id, { ask: t.past.at(-1)!, past: t.past.slice(0, -1), changed: undefined })}>{c.s.rep.undo}</button>}</div></div>
    {r.err ? <Problem err={r.err} retry={r.retry} /> : r.a ? <><AnswerView r={r.a} view={t.view} setView={(view) => patchTurn(t.id, { view })} busy={r.busy} />
      <div class="follow"><button class="g-primary" disabled={r.busy || r.a.value == null} onClick={add}>{c.s.follow.add}</button>{target.value && <p class="fine into">{fill(c.s.follow.into, { x: target.value })} <button class="inline" onClick={() => bridge.fresh()}>{c.s.follow.fresh}</button></p>}<h2>{c.s.follow.title}</h2><div class="chips">{followUps(c, r.a).map((f) => <button key={f.label} onClick={() => tap(f)}>{f.label}</button>)}</div></div></> : <p class="fine wait">{c.s.answer.working}</p>}
  </article>;
}
/** Leaves out parts about a campaign that doesn't run here, and splits into places as big as the person's own. */
function fits(c: Ctx, x: CatSection, area: Place | null) {
  if (!area) return true; const d = x.query.dimension && dim(c.m, x.query.dimension); if (d && d.role === "place" && d.level! <= dim(c.m, area.dim)!.level!) return false;
  return true;
}
const typeFits = (c: Ctx, types: string[] | undefined, camp: string) => !types?.length || !camp || !c.m.campTypes?.[camp] || types.includes(c.m.campTypes[camp]);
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
  const c = ctx.value!, x: Message = t.msg; return <article id={"turn-" + t.id} class="turn mail"><p class="fine"><span class="tag" data-tag="simulated">{c.s.simulated}</span> {c.s.today.via[x.channel] ?? x.channel}, {date(c, x.at, true)}. {x.simulated ? c.s.rep.simNote : c.s.rep.sendNote}</p><h2>{x.subject}</h2><p class="mail-body">{x.text}</p>{x.report && <button class="g-primary" onClick={() => bridge.open(x.report!)}>{c.s.rep.openRep}</button>}</article>;
}
function SearchTurn({ t }: { t: Extract<Turn, { kind: "search" }> }) {
  const c = ctx.value!, r = match(c, t.q, home.value), y = c.s.type;
  return <article id={"turn-" + t.id} class="turn search"><p class="typed">{t.q}</p><div class="answer"><p class="g-lead">{r.unsure ?? (r.later ? fill(y.later, { x: r.later }) : fill(y.none, { q: t.q }))}</p>{!r.unsure && <p>{y.nearest}</p>}<div class="chips col">{r.others.map((o) => <button key={o.label} onClick={() => o.kind === "ask" ? askTurn(o.ask) : addTurn({ id: uid(), kind: "report", key: o.key })}>{o.label}</button>)}</div><p><a href="#/data">{c.s.tabs.all}</a></p></div></article>;
}
function Composer() {
  const c = ctx.value!, y = c.s.type, [q, setQ] = useState("");
  const send = (e: Event) => { e.preventDefault(); const t = q.trim(); if (!t) return; const r = match(c, t, home.value); setQ(""); (document.activeElement as HTMLElement | null)?.blur();
    const from = `“${t}” ${r.matched.length ? fill(y.found, { words: r.matched.slice(0, 5).join(", ") }) : ""}${r.ignored.length ? ` ${fill(y.ignored, { words: r.ignored.slice(0, 5).join(", ") })}` : ""}${r.past ? ` ${y.past}` : ""}${r.cant ? ` ${r.cant}` : ""}`;
    if (r.ask) askTurn(r.ask, from); else if (r.report) addTurn({ id: uid(), kind: "report", key: r.report }); else addTurn({ id: uid(), kind: "search", q: t }); };
  return <form class="composer" role="search" onSubmit={send}><label for="q">{y.label}</label><div><input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder={y.placeholder} value={q} onInput={(e) => setQ(e.currentTarget.value)} /><button type="submit">{y.go}</button></div><p>{y.note}</p></form>;
}
export function Ask() {
  const c = ctx.value!; useEffect(() => { if (!turns.value.length) { const k = lead(c, home.value).key; turns.value = [{ id: uid(), kind: "ask", ask: newAsk(c, k, fitArea(c, k)), past: [] }]; } }, []);
  const l = turns.value; return <><h1 class="visually-hidden">{c.s.tabs.ask}</h1><div class="thread">{l.map((t, i) => t.kind === "ask" ? <AskTurnView key={t.id} t={t} last={i === l.length - 1} /> : t.kind === "report" ? <ReportTurn key={t.id} t={t} /> : t.kind === "message" ? <MessageTurn key={t.id} t={t} /> : <SearchTurn key={t.id} t={t} />)}</div><div class="sheet-of ask-more"><Composer /></div></>;
}

