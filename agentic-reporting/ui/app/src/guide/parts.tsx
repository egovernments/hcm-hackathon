/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ask, DimInfo, MeasureInfo, Place, Section } from "./types.ts";
import "../../../shared/pickers.js";
import { newAsk, asRange, coversOther, periodsFor, inside, refName, areaLabel, band, pairOf, partCols, askTitle, byChoices, campaigns, cap, cmpLabel, compareChoices, date, dim, dLabel, followUps, headline, isInside, measure, mLabel, mPlain, num, OFTEN, ofN, pickable, settle, share, show, timeChoices, timeDates, timeLabel, vLabel, type Answer, type Choice, type Ctx } from "./ask.ts";
import { Beside, Band, Bars, highLine, Line, PlaceMap, Silent, Vs, type Series } from "./charts.tsx";
import { fill } from "./strings.ts";
import { ask as net } from "../net.ts";
import { askTurn, ctx, down, getAnswer, home, me, model, Refused, runQuery, s, told } from "./store.ts";

// ---- sheet: one place to choose, used everywhere --------------------------------------------------------------
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; const back = document.activeElement as HTMLElement | null; d.showModal(); document.documentElement.classList.add("locked"); return () => { document.documentElement.classList.remove("locked"); d.close(); back?.focus?.({ preventScroll: true }); }; }, []);
  return <dialog ref={ref} class="g-sheet" aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
    <div class="sheet-in"><header><h2>{title}</h2><button class="g-quiet" onClick={onClose}>{s.value.close}</button></header><div class="sheet-body">{children}</div></div>
  </dialog>;
}
type Opt = { key: string; label: string; note?: string; group: string; hay?: string };
export function Options({ opts, value, pick, groups, blocked }: { opts: Opt[]; value: string; pick: (k: string) => void; groups?: Record<string, string>; blocked?: { label: string; why: string }[] }) {
  const [q, setQ] = useState(""); const c = s.value, n = q.trim().toLowerCase();
  const hit = opts.filter((o) => !n || `${o.label} ${o.note ?? ""} ${o.hay ?? ""}`.toLowerCase().includes(n)), order = [...new Set(hit.map((o) => o.group))];
  return <div class="options">
    {opts.length > 9 && <input type="search" value={q} placeholder={c.search} aria-label={c.search} onInput={(e) => setQ(e.currentTarget.value)} />}
    {!hit.length && <p>{fill(c.nothing, { q })}</p>}
    {order.map((g) => <section key={g}>{groups?.[g] && <h3>{groups[g]}</h3>}<ul>{hit.filter((o) => o.group === g).map((o) => <li key={o.group + o.key}><button class="g-opt" aria-pressed={o.key === value} onClick={() => pick(o.key)}><span>{o.label}</span>{o.note && <small>{o.note}</small>}</button></li>)}</ul></section>)}
    {!!blocked?.length && !n && <section><h3>{c.notOffered}</h3><ul class="blocked">{blocked.map((b) => <li key={b.label}><b>{b.label}.</b> {b.why}</li>)}</ul></section>}
  </div>;
}

// ---- the sentence ----------------------------------------------------------------------------------------------
/** A real button cannot break across lines, and a sentence has to. */
export const Blank = ({ slot, onTap, children }: { slot?: string; onTap: () => void; children: ComponentChildren }) => <span role="button" tabIndex={0} class="g-blank" data-slot={slot} aria-haspopup={slot ? "dialog" : undefined} onClick={onTap} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onTap(); } }}>{children}</span>;
type Slot = "measure" | "by" | "area" | "campaign" | "time" | "compare";
export function slotText(c: Ctx, a: Ask, k: Slot): string {
  if (k === "measure") return low(mLabel(c, measure(c.m, a.measure)!));
  if (k === "by") return a.by === "total" ? c.s.byTotal : a.by === "day" ? c.s.byDay : fill(c.s.byX, { x: dLabel(c, dim(c.m, a.by)!) });
  if (k === "area") return areaLabel(c, a.area, true);
  if (k === "campaign") return a.campaign ? vLabel(c, "campaign", a.campaign) : c.s.bothCampaigns;
  if (k === "time") return timeLabel(c, a.time);
  return cmpLabel(c, a.compare, a);
}
const low = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
export function Sentence({ ask, onChange }: { ask: Ask; onChange: (a: Ask, changed: (keyof Ask)[]) => void }) {
  const c = ctx.value!, [open, setOpen] = useState<Slot | null>(null), x = measure(c.m, ask.measure)!;
  const camp = campaigns(c.m, x, ask.area), text = camp.length > 0 ? c.s.sentence : c.s.sentenceNoCampaign;
  const put = (k: Slot, v: Partial<Ask>) => { const r = settle(c, { ...ask, ...v }, k); setOpen(null); onChange(r.ask, r.changed); };
  return <>
    <p class="g-sentence" role="group" aria-label={c.s.sentenceLabel}>{text.split(/(\{\w+\})/).map((t) => { const k = /^\{(\w+)\}$/.exec(t)?.[1] as Slot | undefined; if (k === "campaign" && camp.length < 2) return ask.campaign; return k ? <Blank key={k} slot={k} onTap={() => setOpen(k)}>{slotText(c, ask, k)}</Blank> : t; })}</p>
    {open && <Sheet title={c.s.slots[open]} onClose={() => setOpen(null)}><Picker c={c} ask={ask} x={x} slot={open} put={(v) => put(open, v)} /></Sheet>}
  </>;
}
function Picker({ c, ask, x, slot, put }: { c: Ctx; ask: Ask; x: MeasureInfo; slot: Slot; put: (v: Partial<Ask>) => void }) {
  if (slot === "measure") return <Options value={ask.measure} pick={(k) => put({ measure: k, ...(defaultCmp(c, k)) })} groups={{ ...c.s.topics, often: c.s.often }} opts={[...OFTEN.map((k) => pickable(c.m).find((m) => m.key === k)).filter((m): m is MeasureInfo => !!m && (!ask.area || !hasTarget(m) || campsFit(c, m, ask.area))).map((m) => ({ ...m, group: "often" })), ...sortTopics(pickable(c.m)).filter((m) => !ask.area || !m.dims.includes("campaign") || campsFit(c, m, ask.area))].map((m) => ({ key: m.key, label: mLabel(c, m), note: mPlain(c, m), group: m.group, hay: `${m.synonyms.join(" ")} ${c.s.words[m.key] ?? ""}` }))} />;
  const list = (ch: Choice[]): Opt[] => ch.map((o) => ({ key: o.key, label: cap(o.label), note: o.plain, group: o.group }));
  if (slot === "by") { const b = byChoices(c, x, ask.area); const groups = Object.fromEntries(b.ok.map((o) => [o.group, o.group === "total" ? "" : c.s.byNotes[o.group] ?? ""])); return <Options value={ask.by} pick={(k) => put({ by: k })} groups={groups} opts={list(b.ok)} blocked={b.no} />; }
  if (slot === "time" && periodsFor(c.m, ask.campaign).length && (x.timed || x.overRange === "cycle")) return <Days c={c} ask={ask} put={put} />;
  if (slot === "time") return <Options value={ask.time} pick={(k) => put({ time: k })} opts={list(timeChoices(c, x, ask.campaign))} blocked={x.series ? [] : [{ label: c.s.slots.time.replace(/\s*\?$/, ""), why: c.s.why_no.time }]} />;
  if (slot === "compare") { const b = compareChoices(c, ask, x); return <Options value={ask.compare} pick={(k) => put({ compare: k })} opts={list(b.ok)} blocked={b.no} />; }
  if (slot === "campaign") return <Options value={ask.campaign ?? "*"} pick={(k) => put({ campaign: k })} opts={campaigns(c.m, x, ask.area).map((v) => ({ key: v, label: vLabel(c, "campaign", v), note: timeDates(c, "all", v), group: "" }))} blocked={campaigns(c.m, x, ask.area).length > 1 ? [{ label: c.s.bothAtOnce, why: c.s.bothWhy }] : []} />;
  const { opts, wide } = areaOptions(c, (p) => !!areaFilterOk(c, x, p));
  return <Options value={ask.area ? `${ask.area.dim}=${ask.area.value}` : "*"} pick={(k) => { if (k === "*") return put({ area: null }); const i = k.indexOf("="); put({ area: { dim: k.slice(0, i), value: k.slice(i + 1) } }); }} groups={Object.fromEntries(opts.map((o) => [o.group, o.group]))} opts={opts} blocked={wide ? [{ label: cap(c.s.allAreas), why: c.s.why_no.area }] : []} />;
}
const RANGE = "date-range" as any;
/** Any days of the campaign, with its cycles as quick choices. Nothing changes until the person says so, because each change counts again. */
function Days({ c, ask, put }: { c: Ctx; ask: Ask; put: (v: Partial<Ask>) => void }) {
  const ps = periodsFor(c.m, ask.campaign), y = ps.find((p) => ask.time === `cycle:${p.cycle}`), start = asRange(ask.time) ?? (y ? { from: y.from, to: y.to } : null), [at, setAt] = useState(start), t = c.s.dates;
  return <div class="days"><RANGE label={t.label} locale={c.lang === "fr" ? "fr" : "en-GB"} words={t.words} days={daysOf(ps, (n) => fill(t.day, { n }), (k) => cap(timeLabel(c, `cycle:${k}`)))} choices={ps.length > 1 ? ps.map((p) => ({ label: `${cap(timeLabel(c, `cycle:${p.cycle}`))}, ${timeDates(c, `${p.from}..${p.to}`)}`, from: p.from, to: p.to })) : []} value={at} onrangechange={(e: any) => setAt(e.detail.all ? null : { from: e.detail.from, to: e.detail.to })} />
    <button class="g-primary" onClick={() => put({ time: at ? `${at.from}..${at.to}` : "all" })}>{t.use}</button></div>;
}
const daysOf = (ps: ReturnType<typeof periodsFor>, note: (n: number) => string, name: (k: string) => string) => ps.flatMap((p) => Array.from({ length: (Date.parse(p.to) - Date.parse(p.from)) / 864e5 + 1 }, (_, i) => ({ date: new Date(Date.parse(p.from) + i * 864e5).toISOString().slice(0, 10), group: name(p.cycle), note: note(i + 1) })));
/** Only places inside the person's own area, and only ones this number can be narrowed to. */
export function areaOptions(c: Ctx, can: (p: Place) => boolean): { opts: Opt[]; wide: boolean } {
  const h = home.value, opts: Opt[] = []; const all = { key: "*", label: cap(c.s.allAreas), group: "" };
  let any = false;
  if (!h) opts.push(all); else if (can(h)) { any = true; opts.push({ key: `${h.dim}=${h.value}`, label: areaLabel(c, h, true), group: c.s.mine }); }
  const seen = new Set<string>();
  for (const d of c.m.dims.filter((d) => d.role === "place" && !d.coded && d.level! > 0).sort((a, b) => a.level! - b.level!)) for (const v of Object.keys(c.m.places[d.key] ?? {}).sort(byNumber)) {
    const p = { dim: d.key, value: v }, lab = `${d.level}|${v}`; if (seen.has(lab) || (h && (h.value === v || !isInside(c.m, p, h))) || !can(p)) continue; seen.add(lab); any = true;
    opts.push({ key: `${d.key}=${v}`, label: areaLabel(c, p), note: areaLabel(c, p, true).split(", ").slice(1).join(", "), group: cap(dLabel(c, d)) });
  }
  if (!any) return { opts: [all], wide: true }; return { opts, wide: false };
}
import { areaFilter, campsOf, defaultCompare, hasTarget } from "./ask.ts";
const defaultCmp = (c: Ctx, k: string) => ({ compare: defaultCompare(measure(c.m, k)!) });
/** Bed-net numbers are empty where only the medicine campaign runs, and the other way round. */
const campsFit = (c: Ctx, m: MeasureInfo, p: Place) => { const here = campsOf(c.m, p).join(" "); return !here || campaigns(c.m, m, p).length > 0; };
const areaFilterOk = (c: Ctx, x: MeasureInfo, p: Place) => areaFilter(c.m, x.dims, p);
const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
const TOPICS = ["Results", "Targets", "Delivery", "Checks", "People", "Safety", "Supplies", "Stock", "Team", "Teams", "Data quality", "Supervision", "Plan", "Places"];
export const sortTopics = <T extends { group: string }>(l: T[]) => [...l].sort((a, b) => (TOPICS.indexOf(a.group) + 99) % 99 - (TOPICS.indexOf(b.group) + 99) % 99);

// ---- an answer -------------------------------------------------------------------------------------------------
export function useAnswer(ask: Ask | null) {
  const c = ctx.value, [st, set] = useState<{ a?: Answer; err?: Error; busy: boolean }>({ busy: true }), [n, again] = useState(0);
  useEffect(() => { if (!c || !ask) return; let live = true; set((p) => ({ a: p.a, busy: true })); getAnswer(c, ask).then((a) => live && set({ a, busy: false }), (err) => live && set({ err, busy: false })); return () => { live = false; }; }, [c?.m.version, c?.lang, JSON.stringify(ask), n]);
  return { ...st, retry: () => again(n + 1) };
}
export const Problem = ({ err, retry }: { err: Error; retry: () => void }) => { const c = s.value; return <div class="notice" role="alert"><p>{err instanceof Refused ? (c.answer.why as Record<string, string>)[err.code] ?? fill(c.answer.failed, { why: err.message }) : c.answer.failedNet}</p><button onClick={retry}>{c.retry}</button></div>; };

export function AnswerView({ r, view, setView, busy }: { r: Answer; view?: "chart" | "table" | "map"; setView: (v: "chart" | "table" | "map") => void; busy?: boolean }) {
  const c = ctx.value!, x = measure(c.m, r.ask.measure)!, h = headline(c, r), [how, setHow] = useState(false), a = r.ask, t = c.s.answer;
  const empty = r.value == null && !r.rows.length, hasMap = !c.small && r.rows.some((q) => q.value != null && c.m.places[a.by]?.[q.key]?.at), views: ("chart" | "table" | "map")[] = ["chart", "table", ...(hasMap ? ["map" as const] : [])];
  const v = view && views.includes(view) ? view : "chart", few = r.rows.filter((q) => q.n < r.minN && (q.n || !hasTarget(x))).length, refV = a.compare === "average" || a.compare === "target" ? r.ref : null;
  const own = home.value && !a.area;
  return <div class={"answer" + (busy ? " busy" : "")} aria-busy={busy}>
    <div class="said" aria-live="polite"><p class="g-lead">{h.main}</p>{h.rest.length > 0 && <p class="then">{h.rest.join(" ")}</p>}
      <p class="under">{r.band ? <Band c={c} band={r.band} /> : <Vs c={c} v={r.verdict} said={r.said} />}<span>{[ofN(c, x, r.value, r.n, r.of), coversOther(c, a) || timeDates(c, a.time, a.campaign)].filter(Boolean).join(", ")}</span></p>
      {own && !areaFilterOk(c, x, home.value!) && <p class="fine">{t.wholeArea}</p>}</div>
    {!empty && r.rows.length > 0 && <>
      <div class="g-views"><div class="g-tabs" role="group" aria-label={t.view}>{views.map((k) => <button key={k} aria-pressed={v === k} onClick={() => setView(k)}>{t[k]}</button>)}</div>{v === "chart" && a.by !== "day" && refV != null && <p class="ref-key"><i />{fill(t.refLine, { ref: cap(refName(c, r.refKey)), v: show(c, x, refV) })}</p>}</div>
      {v === "map" ? <PlaceMap c={c} x={x} rows={r.rows} dim={a.by} onOpen={(k) => { const q = newAsk(c, x.key, { dim: a.by, value: k }, { time: a.time, compare: a.compare, campaign: a.campaign }); if (q.area?.value === k) askTurn(q); }} /> : v === "table" ? <AnswerTable c={c} x={x} r={r} /> : a.by === "day"
        ? <Line c={c} x={x} series={[{ name: mLabel(c, x), points: r.rows.map((q) => ({ t: q.key, v: q.value, n: q.n, of: q.of })) }]} refV={refV} refName={refV != null ? (a.compare === "average" && !inside(c, a.area) ? areaLabel(c, a.area) : refName(c, r.refKey)) : undefined} />
        : <Bars c={c} x={x} rows={r.rows} refV={refV} refName={refName(c, r.refKey)} few={x.format === "percent" ? r.minN : 0} own={r.band} noKey />}
      {x.format === "percent" && few > 0 && v !== "map" && a.by !== "day" && <p class="fine">{fill(t.fewRows, { n: few, min: r.minN })}</p>}
      {x.format === "percent" && a.by === "day" && few > 0 && <p class="fine">{t.dayFew}</p>}
    </>}
    <button class="g-quiet how" onClick={() => setHow(true)}>{c.s.how.button}</button>
    {how && <How r={r} onClose={() => setHow(false)} />}
  </div>;
}
function AnswerTable({ c, x, r }: { c: Ctx; x: MeasureInfo; r: Answer }) {
  const t = c.s.answer, a = r.ask, before = r.rows.some((q) => q.prev !== undefined), status = r.rows.some((q) => (q.band && q.band !== r.band) || (!q.band && q.verdict)), /* said once above when every row has the same one */ [all, setAll] = useState(false), rows = all ? r.rows : r.rows.slice(0, 25), d = dim(c.m, a.by);
  const same = x.format !== "percent" || (hasTarget(x) && !rows.some((q) => q.of)), pairs = hasTarget(x);
  return <div class="table-wrap" tabIndex={0} role="region" aria-label={t.table}><table><thead><tr><th scope="col">{a.by === "day" ? c.s.byNotes.day && cap(c.s.slots.time.replace(/\s*\?$/, "")) : cap(dLabel(c, d!))}</th><th scope="col" class="num">{mLabel(c, x)}</th>{before && <th scope="col" class="num">{t.before}</th>}{status && <th scope="col">{r.rows.some((q) => q.band) ? t.status : t.compared}</th>}{!same && <th scope="col" class="num">{pairs ? t.ofTarget : t.records}</th>}</tr></thead>
    <tbody>{rows.map((q) => <tr key={q.key}><th scope="row">{q.label}</th><td class="num">{show(c, x, q.value)}</td>{before && <td class="num">{show(c, x, q.prev)}</td>}{status && <td>{q.band ? <Band c={c} band={q.band} /> : <Vs c={c} v={q.verdict} said={q.said} />}</td>}{!same && <td class="num">{pairs ? ofN(c, x, q.value, q.n, q.of) || "–" : Number.isFinite(q.n) ? num(c.lang, q.n) : "–"}</td>}</tr>)}</tbody></table>
    {a.by !== "day" && <Beside c={c} rows={r.rows} />}
    {r.rows.length > 25 && <button class="g-quiet" onClick={() => setAll(!all)}>{all ? c.s.less : fill(c.s.more, { n: r.rows.length - 25 })}</button>}{!all && a.by !== "day" && <Silent c={c} x={x} rows={r.rows.slice(25)} />}</div>;
}

function How({ r, onClose }: { r: Answer; onClose: () => void }) {
  const c = ctx.value!, x = measure(c.m, r.ask.measure)!, h = c.s.how, a = r.ask, [sql, setSql] = useState<string | null>(null);
  const load = async () => { setSql(c.s.answer.working); try { const j = await (await net(`/guide/explain?q=${encodeURIComponent(JSON.stringify(r.plan.main))}`)).json(); setSql(j.sql ?? j.error ?? ""); } catch { setSql(c.s.answer.failedNet); } };
  const covers = [askTitle(c, a), timeDates(c, a.time, a.campaign)].filter(Boolean).join(". ");
  return <Sheet title={h.title} onClose={onClose}><dl class="how-list">
    <dt>{h.what}</dt><dd><b>{mLabel(c, x)}.</b> {mPlain(c, x)}{/[.!?]$/.test(mPlain(c, x)) ? "" : "."}</dd>
    <dt>{h.formula}</dt><dd>{x.formula ? <span class="g-formula">{x.formula}</span> : h.noFormula}</dd>
    <dt>{h.records}</dt><dd>{Number.isFinite(r.n) ? fill(h.recordsV, { n: num(c.lang, r.n) }) : c.s.answer.heldN}{ofN(c, x, r.value, r.n, r.of) ? ` ${show(c, x, r.value)} = ${ofN(c, x, r.value, r.n, r.of)}.` : ""}</dd>
    <dt>{h.covers}</dt><dd>{covers}.{told.get(JSON.stringify(r.plan.main)) && <span class="told"><b>{h.told}</b> {told.get(JSON.stringify(r.plan.main))}</span>}</dd>
    <dt>{h.synced}</dt><dd>{fill(h.syncedV, { last: date(c, c.m.lastRecord, true) })}</dd>
    {(r.verdict || r.rows.some((q) => q.verdict)) && <><dt>{h.judged}</dt><dd>{h.judgedV}</dd></>}
    {a.compare === "target" && <><dt>{c.s.answer.status}</dt><dd>{fill(h.bandsV, { h: highLine(c) })}</dd></>}
  </dl>{me.value?.limits?.sql === false ? <p class="fine">{h.noSql}</p> : sql === null ? <button onClick={load}>{h.sql}</button> : <><pre class="g-sql" tabIndex={0}>{sql}</pre><p class="fine">{h.sqlNote}</p></>}</Sheet>;
}

// ---- one section of a report: drawn from its query alone, so what is previewed is what is saved ----------------------
export function SectionView({ sec, compact }: { sec: Pick<Section, "query" | "show" | "text">; compact?: boolean }) {
  const c = ctx.value!, m = model.value!, [d, set] = useState<string[][] | Error | null>(null), [n, again] = useState(0), [more, setMore] = useState(false), q = sec.query;
  useEffect(() => { if (!q?.kind) return; let live = true; set(null); runQuery(m, q).then((r) => live && set(r), (e) => live && set(e)); return () => { live = false; }; }, [m.version, JSON.stringify(q), n]);
  if (!q?.kind) return sec.text ? <p>{sec.text}</p> : null;
  if (d instanceof Error) return <Problem err={d} retry={() => again(n + 1)} />;
  if (!d) return <p class="fine">{c.s.answer.working}</p>;
  const [head, ...rows] = d; if (!rows.length) return <p>{c.s.answer.none}</p>;
  const mOf = (h: string) => c.m.measures.find((x) => (x.raw ?? x.label) === h && [q.measure, ...(q.measures ?? [])].includes(x.key)) ?? c.m.measures.find((x) => (x.raw ?? x.label) === h);
  const dOf = (h: string): DimInfo | undefined => c.m.dims.find((x) => (x.raw ?? x.label) === h && [q.dimension, q.by, ...(q.columns ?? [])].includes(x.key));
  const x = measure(c.m, q.measure ?? ""), val = (h: string, v: string) => { const k = q.measure && h !== "Records" ? mOf(h) ?? (/^(previous period|value)$/i.test(h) ? x : undefined) : undefined, g = dOf(h); if (g) return g.role === "time" ? date(c, v) : vLabel(c, g.key, v); if (k) return show(c, k, v === "" ? null : +v); if (/^\d{4}-\d\d-\d\d/.test(v)) return date(c, v); if (/^change$|share|percent/i.test(h) && v !== "") return share(c.s, c.lang, +v); return v !== "" && Number.isFinite(+v) ? num(c.lang, +v, Math.abs(+v) < 10 ? 1 : 0) : v || "–"; };
  const pair = (h: string[], r: string[]): [number, number] | undefined => { const i = x ? partCols(c, x).map((k) => h.indexOf(k)) : [], at = x ? h.indexOf(x.raw ?? x.label) : -1; return i.length >= 2 && at >= 0 && i.every((j) => j >= 0) && r[at] !== "" ? pairOf(+r[at], i.map((j) => +r[j])).of : undefined; }, recAt = x?.entity === "performance" && x.key !== "records" ? head.indexOf(measure(c.m, "records")?.raw ?? "") : -1, count = (r: string[]) => +(recAt >= 0 ? r[recAt] : r.at(-1)!), stat = !!x && hasTarget(x);
  const title = (h: string) => { const k = mOf(h), g = dOf(h); return g ? cap(dLabel(c, g)) : k ? mLabel(c, k) : h === "Records" ? c.s.answer.records : h; };
  if (sec.show === "kpi" || q.kind === "value") { const v = rows[0][0] === "" ? null : +rows[0][0], rn = +rows[0].at(-1)!; return <p class="g-kpi"><b>{show(c, x, v)}</b> {x && ofN(c, x, v, rn, pair(head, rows[0])) && <span>{ofN(c, x, v, rn, pair(head, rows[0]))}</span>}</p>; }
  if (sec.show === "line" && q.kind === "series") {
    const by = q.by ? 1 : 0, names = by ? [...new Set(rows.map((r) => r[1]))] : [""], idx = 1 + by; if (rows.length > 1) {
    const series: Series[] = names.slice(0, 6).map((nm) => ({ name: by ? vLabel(c, q.by!, nm) : x ? mLabel(c, x) : "", points: rows.filter((r) => !by || r[1] === nm).map((r) => ({ t: r[0], v: r[idx] === "" ? null : +r[idx], n: by ? undefined : +r.at(-1)! })) }));
    return <Line c={c} x={x} series={series} />; }
  }
  if ((sec.show === "bar" || sec.show === "map") && q.kind === "breakdown" && !q.by) return <Bars c={c} x={x} rows={rows.map((r) => ({ key: r[0], label: vLabel(c, q.dimension!, r[0]), value: r[1] === "" ? null : +r[1], n: count(r), of: pair(head, r), band: stat && recAt >= 0 ? band(x!, r[1] === "" ? null : +r[1], count(r)) : undefined })).filter((r) => !(r.label === c.s.none && !r.value))} max={compact ? 5 : 12} />;
  // The data service adds a last column, "Records", that counts table rows. It means nothing to a reader.
  const keep = head.map((h, i) => i).filter((i) => !(i === head.length - 1 && head[i] === "Records")), lim = more ? 500 : compact ? 8 : 40;
  return <><div class="table-wrap" tabIndex={0} role="region" aria-label={c.s.answer.table}><table><thead><tr>{keep.map((i) => <th key={i} scope="col" class={dOf(head[i]) || i === 0 ? "" : "num"}>{title(head[i])}</th>)}</tr></thead><tbody>{rows.slice(0, lim).map((r, j) => <tr key={j}>{keep.map((i) => i === 0 ? <th key={i} scope="row">{val(head[i], r[i])}</th> : <td key={i} class={dOf(head[i]) ? "" : "num"}>{val(head[i], r[i])}</td>)}</tr>)}</tbody></table></div>{(rows.length > lim || more) && <button class="g-quiet" onClick={() => setMore(!more)}>{more ? c.s.less : fill(c.s.more, { n: rows.length - lim })}</button>}</>;
}
export { followUps, down };
