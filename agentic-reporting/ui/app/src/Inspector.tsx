import { named } from "./names.mjs";
import { useEffect, useState } from "react";
import { ISSUE_COLS, parseIssues, Refused, writeIssues, type Focus } from "./Blocks";
import { convert, mapPlaces, retitle, swapMeasure, waysToShow, type Ways } from "./change";
import { Icon } from "./icons";
import { CheckedBox, ClaimList, useClaims } from "./claims/ClaimsUi";
import { draft } from "./claims/claims.ts";
import { AREA, areaFilters, areaOf, BANDS, cap, dLabel, day, entityOf, explain, filterWords, fmt, friendly, human, isCoverage, isQuality, isRatio, low, mLabel, outOf, ratioOf, limitsOf, periodDates, periodWords, runSection, useOptions, usePack, useValid, type Explained, type Place, type Sectional } from "./lib";
import { Choices, Slot, type Opt } from "./Popover";
import { DatesSlot } from "./Dates";
import { datesIn, followReport, FOR_THESE_DAYS, forPartners, ownDates, PARTNER_DATES, ruleOf, saying, setDates, timeOf } from "./dates";
import { scopeNow, share, toCampaign, useApp } from "./store";
import type { Filter, Pack, Query, Section, Show, Spec } from "./types";

const why = (pack: Pack, q: Query, v?: { code?: string; error?: string }) => v?.error ? friendly(pack, { ok: false, code: v.code ?? "", error: v.error }, q).why || friendly(pack, { ok: false, code: v.code ?? "", error: v.error }, q).title : undefined;

/* ---------- pickers, each limited to what the data API says works ---------- */
function MeasureSlot({ s, onPick }: { s: Section; onPick: (k: string) => void }) {
  const pack = usePack(), k = s.show === "map" ? s.mapMeasure : s.query.measure;
  return <Slot label={k ? low(mLabel(pack, k)) : "choose a number"} aria="Number" empty={!k} wide>{(close) => <MeasureList q={s.show === "map" ? { kind: "breakdown", dimension: s.query.color, measure: "" } : s.query} value={k} flexible onPick={(x) => { close(); onPick(x); }} />}</Slot>;
}
function MeasureList({ q, value, onPick, flexible, slot = "measure", multi }: { q: Query; value?: string | string[]; onPick: (k: string) => void; flexible?: boolean; slot?: "measure" | "measures"; multi?: boolean }) {
  const pack = usePack(), v = useValid(slot === "measure" ? { ...q, measures: undefined } : q, slot);
  const opts: Opt[] | null = v && [...pack.measures.values()].filter((m) => slot === "measure" || m.key !== q.measure).map((m) => {
    const r = v[m.key], e = pack.entities.get(m.entity);
    // Number swaps can bring their own split along, so a misfit is still a valid choice there.
    const off = r?.ok ? undefined : flexible && q.kind !== "series" ? undefined : why(pack, { ...q, measure: m.key }, r) ?? "Doesn't work here";
    return { key: m.key, label: m.label, plain: (m.plain ?? m.formula ?? "") + (!r?.ok && !off ? " (this changes the split)" : "") + (isQuality(m.key) ? " Internal only." : ""), group: r?.ok || off ? e?.label : "With a different split", off };
  }).sort((a, b) => Number(a.group === "With a different split") - Number(b.group === "With a different split"));
  return <Choices options={opts} value={value} onPick={onPick} search multi={multi} />;
}
function DimSlot({ q, slot, onPick, label, none }: { q: Query; slot: "dimension" | "by"; onPick: (k: string | undefined) => void; label: string; none?: string }) {
  return <Slot label={label} aria={slot === "by" ? "Second split" : "Split"} empty={!q[slot]} wide>{(close) => <DimList q={q} slot={slot} value={q[slot]} none={none} onPick={(k) => { close(); onPick(k); }} />}</Slot>;
}
function DimList({ q, slot, value, onPick, none }: { q: Query; slot: "dimension" | "by" | "filter"; value?: string; onPick: (k: string | undefined) => void; none?: string }) {
  const pack = usePack(), v = useValid(q, slot), m = pack.measures.get(q.measure ?? "");
  const closed = (k: string) => slot !== "filter" && m?.groupBy && !m.groupBy.includes(k);
  const opts: Opt[] | null = v && [...(none ? [{ key: "", label: none }] : []), ...[...pack.dimensions.values()].filter((d) => d.type !== "time" && !(slot === "by" && d.key === q.dimension)).map((d) => ({
    key: d.key, label: d.label, plain: d.plain, group: pack.entities.get(d.entity)?.label, off: v[d.key]?.ok && !closed(d.key) ? undefined : m?.notConnected?.includes(d.key) || v[d.key]?.ok ? "Not connected yet" : why(pack, { ...q, dimension: d.key }, v[d.key]) ?? "Doesn't work here",
  }))];
  return <Choices options={opts} value={value ?? ""} onPick={(k) => onPick(k || undefined)} search />;
}
function ValueList({ field, value, onPick }: { field: string; value: string[]; onPick: (v: string[]) => void }) {
  const o = useOptions(field);
  return <Choices multi search value={value} options={o && o.map((x) => ({ key: String(x.value), label: human(String(x.value)) })).filter((x) => x.key !== "(none)")} onPick={(k) => onPick(value.includes(k) ? value.filter((x) => x !== k) : [...value, k])} />;
}
const asList = (f: Filter) => (Array.isArray(f.value) ? f.value : [f.value]).map(String).filter(Boolean);
const mk = (dimension: string, vals: string[], not = false): Filter => ({ dimension, op: vals.length === 1 ? (not ? "neq" : "eq") : not ? "not_in" : "in", value: vals.length === 1 ? vals[0] : vals });
export function Filters({ q, filters, onChange, fixed }: { q: Query; filters: Filter[]; onChange: (f: Filter[]) => void; fixed?: string }) {
  const pack = usePack(); const [adding, setAdding] = useState<string | null>(null);
  return <div className="filters">
    {filters.map((f, i) => { if (!limitsOf([f]).length) return null; const vals = asList(f), no = f.op === "neq" || f.op === "not_in"; return (
      <p key={f.dimension + i} className="sentence">{/^only where/i.test(dLabel(pack, f.dimension)) ? "" : "Only where "}{low(dLabel(pack, f.dimension))} {["eq", "in", "neq", "not_in"].includes(f.op) ? <>
        <button className="slot plain" onClick={() => onChange(filters.map((x, j) => j === i ? mk(f.dimension, vals, !no) : x))} title="Switch between is and is not">{no ? "is not" : "is"}</button>{" "}
        <Slot label={vals.map(human).join(" or ") || "choose"} aria={dLabel(pack, f.dimension)}>{() => <ValueList field={f.dimension} value={vals} onPick={(v) => onChange(v.length ? filters.map((x, j) => j === i ? mk(f.dimension, v, no) : x) : filters.filter((_, j) => j !== i))} />}</Slot></> : filterWords(pack, f).replace(/^\S+/, "")}
        <button className="icon-btn tiny" aria-label={`Remove the limit on ${low(dLabel(pack, f.dimension))}`} onClick={() => onChange(filters.filter((_, j) => j !== i))}><Icon n="x" s={14} /></button></p>); })}
    <Slot label={fixed ?? (filters.length ? "Add another limit" : "Limit to some records")} aria="Limit" empty wide>{(close) => adding
      ? <><button className="pop-back" onClick={() => setAdding(null)}><Icon n="back" s={15} />{dLabel(pack, adding)} is</button><ValueList field={adding} value={asList(filters.find((f) => f.dimension === adding) ?? mk(adding, []))} onPick={(v) => { onChange([...filters.filter((f) => f.dimension !== adding), ...(v.length ? [mk(adding, v)] : [])]); setAdding(null); close(); }} /></>
      : <DimList q={q} slot="filter" onPick={(k) => k && setAdding(k)} />}</Slot>
  </div>;
}

const LOOKS: { k: Show; label: string }[] = [{ k: "kpi", label: "Number" }, { k: "bar", label: "Ranking" }, { k: "line", label: "Trend" }, { k: "table", label: "Table" }, { k: "map", label: "Map" }];

export function ChangePanel({ section: s, spec, onChange, onSpec, say }: { section: Section; spec: Spec; onChange: (s: Section, key?: string) => void; onSpec: (p: Partial<Spec>) => void; say: (m: string) => void }) {
  const pack = usePack(), q = s.query, e = entityOf(pack, q);
  const [ways, setWays] = useState<Ways | null>(null);
  const [places, setPlaces] = useState<{ entity: string; dim: string }[] | null>(null);
  useEffect(() => { let on = true; if (s.show === "map") mapPlaces(pack, s.mapMeasure).then((p) => on && setPlaces(p)); return () => { on = false; }; }, [s.show, s.mapMeasure, pack]);
  useEffect(() => { let on = true; if (s.show !== "text") waysToShow(pack, s).then((w) => on && setWays(w)); return () => { on = false; }; }, [q.measure, s.mapMeasure, pack]);
  const set = (p: Partial<Query>, extra: Partial<Section> = {}) => { const n: Query = { ...q, ...p }; for (const k of Object.keys(n) as (keyof Query)[]) if (n[k] === undefined) delete n[k]; onChange(retitle(pack, s, { ...s, ...extra, query: n })); };
  const pickMeasure = async (k: string) => { const r = await swapMeasure(pack, s, k); onChange(r.s); if (r.said) say(r.said); };
  const mine = ownDates(s), rule = ruleOf(pack, s), forDays = FOR_THESE_DAYS[q.measure ?? ""];
  const period = !e?.hasTime || spec.audience === "partner" ? <span className="fixed">the whole campaign</span> : <DatesSlot of={spec} value={mine ? datesIn(q) : spec.range} aria="Dates of this part" label={mine ? low(periodWords(q.time)) : spec.range ? "the report's dates" : "the whole campaign"} onPick={(d) => { const { covers: _c, dated: _d, ...x } = s, { time: _t, compare, ...y } = q; onChange(retitle(pack, s, { ...x, ownDates: true, query: { ...y, ...(d ? { time: timeOf(d), ...(compare ? { compare } : {}) } : {}) } })); }} />;
  const cols = q.measures ?? [];
  const list = (a: string[]) => a.map((k) => low(mLabel(pack, k))).join(", ");

  return <div className="change">
    {s.show !== "text" && q.kind && <>
      <div className="looks" role="group" aria-label="Show as">{LOOKS.map(({ k, label }) => {
        const off = q.kind === "rows" ? (k === "table" ? null : "This is a list of records, not a number") : ways?.[k] ?? null;
        return <button key={k} aria-pressed={s.show === k} disabled={!!off} title={off ?? undefined} onClick={async () => { if (k !== s.show) onChange(await convert(pack, s, k)); }}><Icon n={k} s={20} />{label}</button>;
      })}</div>
      <div className="sentence big">
        {q.kind === "value" && <>Show <MeasureSlot s={s} onPick={pickMeasure} /> for {period}{q.time && <>, <button className="slot plain" onClick={() => set({ compare: q.compare ? undefined : "previous_period" })}>{q.compare ? "compared with the period before" : "with no comparison"}</button></>}.</>}
        {q.kind === "breakdown" && s.show === "bar" && <>Rank <DimSlot q={q} slot="dimension" label={low(dLabel(pack, q.dimension))} onPick={(d) => set({ dimension: d, by: q.by === d ? undefined : q.by })} /> by <MeasureSlot s={s} onPick={pickMeasure} />, <Order q={q} set={set} />, for {period}, each bar split by <DimSlot q={q} slot="by" none="Nothing" label={q.by ? low(dLabel(pack, q.by)) : "nothing"} onPick={(d) => set({ by: d })} />.</>}
        {q.kind === "breakdown" && s.show !== "bar" && <>One row for each <DimSlot q={q} slot="dimension" label={low(dLabel(pack, q.dimension))} onPick={(d) => set({ dimension: d })} />, showing <MeasureSlot s={s} onPick={pickMeasure} />, <Order q={q} set={set} />, for {period}.</>}
        {q.kind === "series" && <>Show <MeasureSlot s={s} onPick={pickMeasure} /> each <Slot label={q.grain ?? "day"} aria="Step">{(close) => <Choices value={q.grain ?? "day"} options={["day", "week", "month"].map((g) => ({ key: g, label: cap(g) }))} onPick={(g) => { close(); set({ grain: g }); }} />}</Slot>, for {period}, one line for <DimSlot q={{ ...q }} slot="by" none="Everything together" label={q.by ? "each " + low(dLabel(pack, q.by)) : "everything together"} onPick={(d) => set({ by: d })} />.</>}
        {q.kind === "points" && <>One pin for each <Slot label={low(dLabel(pack, q.label ?? q.color))} aria="Place">{(close) => <Choices value={q.label ?? q.color} options={places && places.map((d) => ({ key: d.dim, label: dLabel(pack, d.dim), plain: pack.dimensions.get(d.dim)?.plain }))} onPick={(k) => { close(); set({ ...(q.label ? { label: k } : { color: k }), entity: places!.find((p) => p.dim === k)!.entity }); }} />}</Slot>, coloured by {q.label && !s.mapMeasure && <><b className="fixed">{low(dLabel(pack, q.color))}</b>, or instead by </>}<MeasureSlot s={s} onPick={pickMeasure} />.</>}
        {q.kind === "rows" && <>List each record of {low(e?.label ?? "")}, with <Slot label={`${q.columns?.length} columns`} aria="Columns" wide>{() => <Choices multi search value={q.columns} options={[...pack.dimensions.values()].filter((d) => d.entity === q.entity && !d.sensitive).map((d) => ({ key: d.key, label: d.label, plain: d.plain }))} onPick={(k) => { const has = q.columns!.includes(k), n = has ? q.columns!.filter((c) => c !== k) : [...q.columns!, k]; if (n.length) set({ columns: n }); }} />}</Slot>{e?.hasTime && <>, for {period}</>}.</>}
      </div>
      {((q.kind === "breakdown" && s.show === "table") || q.kind === "value") && <div className="cols"><h4>{q.kind === "value" ? "Other numbers beside it" : "Other columns"}</h4>
        <ul>{cols.map((k, i) => <li key={k}><span>{mLabel(pack, k)}{isQuality(k) && <em className="mini">internal only</em>}</span><button className="icon-btn tiny" disabled={!i} aria-label={`Move ${mLabel(pack, k)} earlier`} onClick={() => { const n = [...cols]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set({ measures: n }); }}><Icon n="up" s={14} /></button><button className="icon-btn tiny" aria-label={`Remove ${mLabel(pack, k)}`} onClick={() => set({ measures: cols.length > 1 ? cols.filter((x) => x !== k) : undefined })}><Icon n="x" s={14} /></button></li>)}</ul>
        <Slot label={cols.length ? "Add or remove" : "Add a number"} aria="Columns" empty wide>{() => <MeasureList q={q} slot="measures" multi value={cols} onPick={(k) => { const n = cols.includes(k) ? cols.filter((x) => x !== k) : [...cols, k].slice(0, 11); set({ measures: n.length ? n : undefined }); }} />}</Slot></div>}
      <Filters q={q.kind === "points" ? { kind: "points", entity: q.entity, color: q.color } : q} filters={q.filters ?? []} onChange={(f) => set({ filters: f.length ? f : undefined })} />
      {q.kind === "breakdown" && s.show === "table" && [q.measure, ...cols].some((k) => k && isCoverage(pack, k)) && <Bands on={s.status !== false} toggle={(v) => onChange({ ...s, status: v })} />}
    </>}
    {mine && s.show !== "text" && <p className="hint">This part has its own dates. <button className="link" onClick={() => onChange(followReport(pack, spec, s))}>Use the report's dates</button></p>}
    {spec.range && !mine && rule === "to-end" && forDays && pack.measures.has(forDays) && <p className="hint">This compares the work so far with the full target. <button className="link" onClick={() => pickMeasure(forDays)}>Compare with the target for these days</button></p>}
    {s.needs && <p className="hint">This part needs data that isn't loaded yet: {s.needs}</p>}
    {s.show === "text" && (s.block === "issues" ? <Issues s={s} spec={spec} onChange={onChange} /> : <Writer s={s} spec={spec} onChange={onChange} />)}
    <label className="field">Title<input value={named(s.title)} maxLength={120} onChange={(ev) => onChange({ ...s, title: ev.target.value, auto: false } as Section, s.id + "title")} /></label>
    {s.show !== "text" && <label className="field">Note under it<textarea rows={2} value={s.note ?? ""} placeholder="Anything the reader should know" onChange={(ev) => onChange({ ...s, note: ev.target.value }, s.id + "note")} /></label>}
    <label className="tick"><input type="checkbox" checked={!!s.internalOnly} onChange={(ev) => onChange({ ...s, internalOnly: ev.target.checked })} /> Leave this out of the partner version</label>
    {s.from && <p className="hint">Borrowed from "{s.from}". The original has not changed.</p>}
    <span hidden>{list(cols)}</span>
  </div>;
}
function Order({ q, set }: { q: Query; set: (p: Partial<Query>) => void }) {
  const v = q.sortBy === "group" ? "name" : q.sort === "asc" ? "asc" : "desc", lim = q.limit ?? 12;
  return <><Slot label={{ desc: "highest first", asc: "lowest first", name: "in name order" }[v]!} aria="Order">{(c) => <Choices value={v} options={[{ key: "desc", label: "Highest first" }, { key: "asc", label: "Lowest first" }, { key: "name", label: "In name order" }]} onPick={(k) => { c(); set(k === "name" ? { sortBy: "group", sort: "asc" } : { sortBy: undefined, sort: k as "asc" }); }} />}</Slot>,{" "}
    <Slot label={`up to ${lim}`} aria="How many">{(c) => <Choices value={String(lim)} options={[5, 10, 20, 50, 100, 500].map((n) => ({ key: String(n), label: String(n) }))} onPick={(k) => { c(); set({ limit: +k }); }} />}</Slot></>;
}
function Bands({ on, toggle }: { on: boolean; toggle: (v: boolean) => void }) {
  const pack = usePack(), h = Math.round(pack.highLine * 100);
  return <div className="bands"><label className="tick"><input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} /> Show status bands</label>
    {on && <><div className="band-list">{BANDS.map((b) => <span key={b} className="status" data-status={b}>{cap(b.toLowerCase())}</span>)}</div>
      <p className="hint">Low is under 70%, Moderate from 70% to under {h}%, High {h}% and over. Low activity is under 10 records.</p></>}</div>;
}
function Issues({ s, spec, onChange }: { s: Section; spec: Spec; onChange: (s: Section, k?: string) => void }) {
  const app = useApp(), pack = usePack(), rows = parseIssues(s.text), put = (r: string[][], k?: string) => onChange({ ...s, text: r.length ? writeIssues(r) : "" }, k);
  const why = ["check_reason_own", "check_reason"].find((k) => pack.dimensions.has(k)), canFill = pack.dimensions.has("check_result") && !!why; const [msg, setMsg] = useState("");
  const set = (i: number, j: number, v: string) => put(rows.map((r, a) => a === i ? ISSUE_COLS.map((_, b) => b === j ? v : r[b] ?? "") : r), s.id + i + j);
  const fill = async () => {
    const probe = await scopeNow(app, { ...spec, sections: [{ id: "fill", title: "Worth checking", show: "table", query: { kind: "rows", entity: "area_checks", columns: ["area", "check", why!], limit: 20, filters: [{ dimension: "check_result", op: "eq", value: "Needs a look" }] } }] }).catch(() => null);
    if (!probe) return setMsg("The limits for this role could not be checked just now. Try again in a moment.");
    if (!probe.sections.length) return setMsg("That list is not open to your role.");
    const r = await runSection(pack, probe.sections[0].query, probe.filters, true);
    if (!r.result?.ok || !r.result.rows.length) return setMsg("Nothing is worth checking at the moment.");
    const add = r.result.rows.map(([a, c, w]) => [`${a}: ${low(String(c))}`, "Open", "High", String(w).replace(/;\s*campaign:.*$/i, ""), "Area checks"]).filter((x) => !rows.some((y) => y[0] === x[0]));
    setMsg(add.length ? "" : "Those places are already in the log."); if (add.length) put([...rows, ...add]);
  };
  return <div className="issue-edit">{rows.map((r, i) => <fieldset key={i}><legend className="visually-hidden">Issue {i + 1}</legend>
    <input aria-label="Issue" placeholder="What is the problem?" value={r[0] ?? ""} onChange={(e) => set(i, 0, e.target.value)} />
    <div className="two"><select aria-label="Status" value={r[1] || "Open"} onChange={(e) => set(i, 1, e.target.value)}>{["Open", "In progress", "Resolved"].map((o) => <option key={o}>{o}</option>)}</select><select aria-label="Priority" value={r[2] || "Medium"} onChange={(e) => set(i, 2, e.target.value)}>{["High", "Medium", "Low"].map((o) => <option key={o}>{o}</option>)}</select></div>
    <textarea aria-label="Notes" rows={2} placeholder="What is being done, and by which role. No names." value={r[3] ?? ""} onChange={(e) => set(i, 3, e.target.value)} />
    <div className="two"><select aria-label="Which part of this report shows it" value={r[4] ?? ""} onChange={(e) => set(i, 4, e.target.value)}><option value="">No linked data</option>{[...new Set([r[4], ...spec.sections.filter((x) => x.query.kind).map((x) => x.title)].filter(Boolean))].map((t) => <option key={t}>{t}</option>)}</select><button className="link" onClick={() => put(rows.filter((_, a) => a !== i))}>Remove</button></div></fieldset>)}
    <div className="row-btns"><button className="btn small" onClick={() => put([...rows, ["", "Open", "Medium", "", ""]])}>Add an issue</button>{canFill && <button className="btn small quiet" onClick={fill}>Fill from "Worth checking"</button>}</div>{msg && <p className="hint" role="status">{msg}</p>}</div>;
}
function Writer({ s, onChange }: { s: Section; spec: Spec; onChange: (s: Section, k?: string) => void }) {
  const pack = usePack(), cl = useClaims(), [none, setNone] = useState(false), had = !!s.text?.trim();
  const write = () => { const d = cl?.facts ? draft(cl.facts) : ""; setNone(!d); if (d) onChange({ ...s, text: [(s.text ?? "").trim(), d, `*Figures as of ${pack.asOf.lastDay ? day(pack.asOf.lastDay, true) : "today"}. They don't update by themselves.*`].filter(Boolean).join("\n\n") }); };
  const put = (text: string, k = "text") => onChange({ ...s, text }, k === "text" ? s.id + "text" : undefined);
  return <div className="writer">{!had && <button className="btn small primary" disabled={!cl?.facts} onClick={write}>{cl?.facts || cl?.failed ? "Write a first draft from this page" : "Reading the page…"}</button>}
    <label className="field">Words<CheckedBox s={s} placeholder={s.block === "conclusion" ? "What does this show? What should happen next, and which role does it?" : "Write here"} onText={put} /></label>
    <ClaimList s={s} onText={(t) => put(t, "fix")} />
    <p className="hint">**Two stars** make bold. A line starting with - makes a list. Use roles or codes, never people's names.</p>
    {had && <button className="btn small quiet" disabled={!cl?.facts} onClick={write}>Add the main figures from this page</button>}<p className="hint" role="status">{none ? "There are no figures on the page to use yet." : "Drafts use fixed rules, not AI, and only figures on this page."}</p></div>;
}

/* ---------- how is this counted? ---------- */
export function CountedPanel({ section: s, spec, focus, onFocus }: { section: Section; spec: Spec; focus: Focus; onFocus: (f: Focus) => void }) {
  const pack = usePack(), app = useApp();
  const mains = [s.mapMeasure ?? s.query.measure ?? s.query.size, ...(s.query.measures ?? [])].filter((k): k is string => !!k), key = focus.measure ?? mains[0], m = pack.measures.get(key ?? "");
  const [st, set] = useState<{ x: Explained; run: Sectional; whole?: number | null } | null>(null);
  const base: Query = s.show === "map" ? { kind: "breakdown", dimension: s.query.color, measure: key, limit: 500, ...(s.query.filters ? { filters: s.query.filters } : {}) } : s.query;
  const none = focus.group?.value === "(none)";
  let q: Query = base;
  if (key && focus.group && !none) q = { kind: "value", measure: key, ...(base.time ? { time: base.time } : {}), filters: [...(base.filters ?? []).filter((f) => f.dimension !== focus.group!.dimension), { dimension: focus.group.dimension, op: "eq", value: focus.group.value.replace(/, .+ only$/, "") }] };
  else if (key && focus.time && base.kind === "series" && (base.grain ?? "day") === "day") q = { kind: "value", measure: key, time: { from: focus.time + "T00:00:00Z", to: new Date(Date.parse(focus.time + "T00:00:00Z") + 864e5).toISOString() }, ...(base.filters ? { filters: base.filters } : {}) };
  else if (key && base.kind === "value") q = { ...base, measure: key, measures: undefined, compare: undefined };
  const id = JSON.stringify([q, spec.filters]);
  useEffect(() => {
    let on = true; set(null); if (s.hidden) return;
    (async () => {
      const rt = q.kind === "value" ? ratioOf(pack, key) : null, run = await runSection(pack, q, spec.filters, true, rt ? [rt.top, rt.bottom] : []), x = await explain(run.query); let whole: number | null = null;
      if (focus.group && m?.format === "percent") { const w = await runSection(pack, { kind: "value", measure: key!, ...(base.time ? { time: base.time } : {}) }, spec.filters, true); if (w.result?.ok) whole = w.result.rows[0]?.[0] as number; }
      if (on) set({ x, run, whole });
    })(); return () => { on = false; };
  }, [id]);
  if (s.hidden) return <p className="hint">This detail is not open to your role. {s.hidden}</p>;
  if (s.show === "text") return <p className="hint">These are words someone wrote, not a count from the data.</p>;
  const e = pack.entities.get(m?.entity ?? s.query.entity ?? ""), r = st?.run.result, single = q.kind === "value";
  const v = single && r?.ok ? r.rows[0]?.[0] : null, n = single && r?.ok ? r.rows[0]?.[r.columns.findIndex((c) => c.role === "count")] : null;
  const top = typeof v === "number" && typeof n === "number" && m?.format === "percent" ? Math.round(v * n) : null, exact = top !== null && Math.abs((v as number) * (n as number) - top) < 1e-6;
  const rt = single && r?.ok ? ratioOf(pack, key) : null, at = (k: string) => r?.ok ? r.rows[0]?.[r.columns.findIndex((c) => c.key === k)] : null;
  const parts = m?.formula?.split(/\s*÷\s*/), lim = [...(st?.run.query.filters ?? [])];
  const place = focus.group ? human(focus.group.value) : focus.time ? day(focus.time, true) : null;
  return <div className="counted">
    {mains.length > 1 && <div className="tabs-mini">{mains.map((k) => <button key={k} className="chip" aria-pressed={k === key} onClick={() => onFocus({ ...focus, measure: k, value: undefined })}>{mLabel(pack, k)}</button>)}</div>}
    {m ? <><h3>{m.label}{place && <> <span className="in">in {place}</span></>}</h3>
      {single && (v !== null && v !== undefined ? <p className="counted-v"><b>{fmt(v, m)}</b>{rt && isRatio(v, at(rt.top), at(rt.bottom)) ? <span>{mLabel(pack, rt.top)}: {fmt(at(rt.top))}. {mLabel(pack, rt.bottom)}: {fmt(at(rt.bottom))}.</span> : exact && parts?.length === 2 ? <span>That is {fmt(top)} of {fmt(n)} {outOf(pack, key)}.</span> : null}</p> : !st ? <p className="hint">Working it out…</p> : <p className="hint">Nothing recorded for these choices.</p>)}
      {typeof st?.whole === "number" && <p className="hint">For all places together: {fmt(st.whole, m)}.</p>}
      {m.plain && <p>{m.plain.replace(/\.?$/, ".")}</p>}
      {m.formula && <div className="formula" aria-label={`Formula: ${m.formula}`}>{parts!.length === 2 ? <span className="frac"><span>{parts![0]}</span><span>{parts![1]}</span></span> : <span>{m.formula}</span>}</div>}
      {!m.formula && <p className="hint">No plain formula has been written for this yet. The SQL below is exact.</p>}</>
      : <><h3>{e?.label}</h3><p>This is a list of records, not a calculation.</p></>}
    <h4>What was counted</h4>
    <ul className="facts"><li>{e?.plain ?? cap(e?.grain ?? "")}</li><li>Period: {q.time ? periodDates(q.time, pack.asOf) ?? periodWords(q.time) : "everything recorded"}{!e?.hasTime && " (these records have no dates)"}</li>
      {limitsOf(lim).map((f) => <li key={f.dimension}>{/^only where/i.test(filterWords(pack, f)) ? cap(filterWords(pack, f)) : `Only where ${filterWords(pack, f)}`}</li>)}
      {st?.x.sql && /isdeleted\W+=?\s*false/i.test(st.x.sql) && <li>Left out: records that were deleted</li>}
      {st?.x.entities && st.x.entities.length > 1 && <li>Uses {st.x.entities.map((k) => low(pack.entities.get(k)?.label ?? k)).join(" and ")}</li>}
      {pack.asOf.lastDay && <li>Data up to {day(pack.asOf.lastDay, true)}. We cannot tell whether some phones still have data to send.</li>}</ul>
    {m && isQuality(m.key) && <p className="hint">Internal number: left out of the partner version.</p>}
    {st && !st.x.ok && <Refused data={st.run} />}
    {st?.x.sql && (app.me?.limits?.sql === false || app.role === "partner" ? <p className="hint">The SQL is hidden for your role.</p> : <Sql sql={st.x.sql} />)}
    {!focus.group && ["breakdown", "series", "points"].includes(base.kind ?? "") && m && <p className="hint">Click a single figure on the page to see that one.</p>}
  </div>;
}
function Sql({ sql }: { sql: string }) {
  const [ok, setOk] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(sql); } catch { const t = document.createElement("textarea"); t.value = sql; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); } setOk(true); setTimeout(() => setOk(false), 1500); };
  return <details className="sql"><summary>SQL sent to the database</summary><pre>{sql}</pre><button className="btn small quiet" onClick={copy}>{ok ? "Copied" : "Copy"}</button><p className="hint">$1, $2 stand for values the server fills in, such as the tenant.</p></details>;
}

/* ---------- the report as a whole ---------- */
export function ReportPanel({ spec, onSpec, say }: { spec: Spec; onSpec: (p: Partial<Spec> | ((s: Spec) => Spec), key?: string) => void; say: (m: string) => void }) {
  const pack = usePack();
  const camp = spec.filters.find((f) => f.dimension === "campaign"), own = spec.sections.filter(ownDates);
  const probe: Query = spec.sections.find((s) => ["value", "breakdown", "series"].includes(s.query.kind ?? ""))?.query ?? { kind: "value", measure: "tasks" };
  return <div className="change">
    <label className="field">Report title<input value={spec.title} maxLength={140} onChange={(e) => onSpec({ title: e.target.value }, "title")} onBlur={() => onSpec((x) => forPartners(pack, x))} /></label>
    <label className="field">Line under the title<textarea rows={2} value={spec.subtitle} onChange={(e) => onSpec({ subtitle: e.target.value }, "subtitle")} onBlur={() => onSpec((x) => forPartners(pack, x))} /></label>
    <h4>For the whole report</h4>
    {pack.dimensions.has("campaign") && <p className="sentence">Campaign: <Slot label={camp ? asList(camp).map(human).join(" and ") : "choose one"} aria="Campaign">{(close) => <CampaignList value={camp ? asList(camp) : []} onPick={(v) => { close(); const c = pack.campaigns.find((k) => k.name === v[0]) ?? (v[0] ? { name: v[0], type: "" } : null), r = toCampaign(pack, spec, c); onSpec(() => r.spec); if (r.swapped || r.dropped) say([r.swapped && `${r.swapped} ${r.swapped === 1 ? "part was" : "parts were"} swapped for the version this campaign uses.`, r.dropped && `${r.dropped} had no version for it and ${r.dropped === 1 ? "was" : "were"} removed.`, "Undo brings them back."].filter(Boolean).join(" ")); }} />}</Slot></p>}
    {spec.sections.some((s) => s.data) ? <><p className="sentence">Area: <span className="fixed">as in the dashboard</span></p><p className="hint">Figures from Superset stay as they were read there. To change the area, change it in the dashboard and make the report again.</p></> : <p className="sentence">Area: <AreaSlot spec={spec} onPick={(fs) => onSpec((x) => ({ ...x, filters: [...x.filters.filter((f) => !AREA.includes(f.dimension)), ...fs] }))} /></p>}
    {pack.periods.length > 0 && spec.audience === "partner" ? <p className="hint">{PARTNER_DATES}</p> : pack.periods.length > 0 && <p className="sentence">Dates: <DatesSlot of={spec} value={spec.range} label={saying(pack, spec).main} onPick={(d) => onSpec((x) => setDates(pack, x, d), "dates")} /></p>}
    {spec.range && own.length > 0 && <p className="hint">{own.length === 1 ? "1 part has its own dates" : `${own.length} parts have their own dates`}: {own.map((s) => s.title).join(", ")}. <button className="link" onClick={() => onSpec((x) => ({ ...x, sections: x.sections.map((s) => ownDates(s) ? followReport(pack, x, s) : s) }))}>Use the report's dates for {own.length === 1 ? "it" : "them"}</button></p>}
    <Filters q={probe} filters={spec.filters.filter((f) => f.dimension !== "campaign" && !AREA.includes(f.dimension))} fixed="Limit the whole report" onChange={(f) => onSpec((x) => ({ ...x, filters: [...x.filters.filter((y) => y.dimension === "campaign" || AREA.includes(y.dimension)), ...f] }))} />
    {!!spec.missing?.length && <><h4>Not on the page yet</h4><p className="hint">The original also has these parts. They need data that isn't loaded.</p><ul className="facts hint">{spec.missing.map((m) => <li key={m.title}><b>{m.title}</b>: {low(m.needs)}</li>)}</ul></>}
    <h4>Paper</h4>
    <div className="seg" role="group" aria-label="Paper direction">{(["portrait", "landscape"] as const).map((o) => <button key={o} aria-pressed={(spec.orientation ?? "portrait") === o} onClick={() => onSpec({ orientation: o })}>{o === "portrait" ? "Upright A4" : "Sideways A4"}</button>)}</div>
    <p className="hint">Sideways suits tables with many columns.</p>
  </div>;
}
/* Only areas this role can see: the sharing service lists them. */
function AreaSlot({ spec, onPick }: { spec: Spec; onPick: (f: Filter[]) => void }) {
  const app = useApp(), lgas = useOptions(app.share ? undefined : "lga"), [ps, set] = useState<Place[] | null>(null);
  useEffect(() => { if (!app.share) return; let on = true; share(app.role, "/options").then((d) => on && set(d.areas ?? [])).catch(() => on && set([])); return () => { on = false; }; }, [app.role, app.share]);
  const now = areaOf(spec.filters), own = app.me?.area && app.me.area.code !== "*" ? app.me.area.label : "everywhere";
  const list: Opt[] | null = app.share ? ps && ps.filter((p) => p.code !== "*" && p.code !== app.me?.area?.code).map((p) => ({ key: p.code, label: p.name, plain: p.label === p.name ? undefined : p.label, group: p.level })) : lgas && lgas.filter((x) => x.value !== "(none)").map((x) => ({ key: "lga:" + x.value, label: String(x.value), group: "District" }));
  return <Slot label={now.at(-1) ?? own} aria="Area" wide>{(close) => <Choices search value={now.join("|")} options={list && [{ key: "", label: cap(own), plain: "Everything this role can see" }, ...list]} onPick={(k) => { close(); onPick(!k ? [] : k.startsWith("lga:") ? [mk("lga", [k.slice(4)])] : areaFilters(k)); }} />}</Slot>;
}
function CampaignList({ value, onPick }: { value: string[]; onPick: (v: string[]) => void }) {
  const o = useOptions("campaign");
  return <Choices value={value.length ? value : [""]} options={o && [...o.filter((x) => x.value !== "(none)").map((x) => ({ key: String(x.value), label: human(String(x.value)) }))]} onPick={(k) => onPick(k ? [k] : [])} />;
}
