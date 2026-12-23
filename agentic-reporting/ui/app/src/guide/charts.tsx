/** @jsxImportSource preact */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Ctx } from "./ask.ts";
import { cap, date, dim, dLabel, hasTarget, mLabel, limits, num, ofN, show, type Row, type Verdict } from "./ask.ts";
import type { MeasureInfo, Model } from "./types.ts";
import { fill } from "./strings.ts";
import { areasSvg } from "../frame/map.mjs";

export const Band = ({ c, band }: { c: Ctx; band?: string }) => band ? <span class="status" data-status={band}>{c.s.bands[band]}</span> : null;
export const Vs = ({ v, said }: { c: Ctx; v?: Verdict; said?: string }) => v && said ? <span class="vs" data-v={v}>{said}</span> : null;

/** Bars with the name above each one, so long place names never squeeze the bar on a phone. */
/** Places without records come last, so a list that is cut names them. The words are the same in reports and files. */
export function Silent({ c, x, rows }: { c: Ctx; x?: MeasureInfo; rows: Row[] }) {
  const t = c.s.answer, l = !x || !hasTarget(x) ? [] : rows.filter((r) => !r.n && r.value == null && r.label !== c.s.none).map((r) => r.label).sort((a, b) => a.localeCompare(b)), more = l.length - 3;
  return l.length ? <p class="fine">{fill(t.silentRows, { n: l.length, names: l.slice(0, 3).join(", ") + (more > 0 ? " " + (more === 1 ? t.other1 : fill(t.others, { n: more })) : "") })}</p> : null;
}
/** What was given where there was no target: real work, but not in the percentage, so it is said and not added in. */
export const Beside = ({ c, rows }: { c: Ctx; rows: Row[] }) => { const l = rows.filter((r) => r.beside); return l.length ? <p class="fine">{fill(c.s.answer.beside, { list: l.slice(0, 4).map((r) => `${r.label}: ${num(c.lang, r.beside!)}`).join(", ") + (l.length > 4 ? ` +${l.length - 4}` : "") })}</p> : null; };
export function Bars({ c, x, rows, refV, refName, max: most = 8, few = 0, own, noKey }: { /** The word already said about the whole: a row says it only when it differs. */ own?: string; c: Ctx; x?: MeasureInfo; rows: Row[]; refV?: number | null; refName?: string; max?: number; few?: number; /** The line for the target is explained beside the switch. */ noKey?: boolean }) {
  const [all, setAll] = useState(false), max = rows.length === most + 1 ? rows.length : most; // never one row alone behind a button
  const shown = all ? rows : rows.slice(0, max), top = Math.max(...rows.map((r) => r.value ?? 0), refV ?? 0, 1e-9);
  const scale = x?.format === "percent" && top <= 1 ? (top > 0.5 ? 1 : top * 1.15) : top * 1.08;
  const alike = rows.length > 1 && rows.every((r) => !r.band && r.verdict === rows[0].verdict); // the same word on every row says nothing
  return <div class="g-bars">
    {!noKey && refV != null && refName && <p class="ref-key"><i />{fill(c.s.answer.refLine, { ref: refName.charAt(0).toUpperCase() + refName.slice(1), v: show(c, x, refV) })}</p>}
    <ul>{shown.map((r) => <li key={r.key} class={r.n < few ? "few" : ""}>
      <span class="bar-name">{r.label}{r.band && r.band !== own ? <Band c={c} band={r.band} /> : !r.band && !alike && <Vs c={c} v={r.verdict} said={r.said} />}</span>
      <div class="track">{r.value != null && <div class="fill" style={{ width: `${Math.max(0, Math.min(1, r.value / scale)) * 100}%` }} />}{refV != null && <i class="ref" style={{ left: `${(refV / scale) * 100}%` }} />}</div>
      <span class="bar-val num">{show(c, x, r.value)}</span>
      <span class="bar-of num">{x && ofN(c, x, r.value, r.n, r.of) || (x?.format !== "percent" || hasTarget(x) || !Number.isFinite(r.n) || rows.some((q) => q.of) ? "" : fill(c.s.answer.total, { n: num(c.lang, r.n) }))}</span>
    </li>)}</ul>
    <Beside c={c} rows={rows} />
    {rows.length > max && <button class="g-quiet" onClick={() => setAll(!all)}>{all ? c.s.less : fill(c.s.more, { n: rows.length - max })}</button>}
    {!all && <Silent c={c} x={x} rows={rows.slice(max)} />}
  </div>;
}

const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(v)); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= v)! * p; };
export type Series = { name: string; points: { t: string; v: number | null; n?: number; of?: [number, number] }[] };
export function Line({ c, x, series, refV, refName }: { c: Ctx; x?: MeasureInfo; series: Series[]; refV?: number | null; refName?: string }) {
  const [at, setAt] = useState<number | null>(null), [play, setPlay] = useState(false);
  const ts = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort(), cur = Math.min(at ?? ts.length - 1, ts.length - 1);
  useEffect(() => { if (!play) return; const h = setTimeout(() => { if (cur >= ts.length - 1) setPlay(false); else setAt(cur + 1); }, 650); return () => clearTimeout(h); }, [play, at]);
  if (ts.length < 2) return null;
  const small = innerWidth < 640, W = small ? 340 : 640, H = small ? 210 : 250, L = 46, R = 14, T = 14, B = 30, vals = series.flatMap((s) => s.points.map((p) => p.v ?? 0)), pct = x?.format === "percent";
  const top = pct ? Math.min(1, nice(Math.max(...vals, refV ?? 0, 0.01))) : nice(Math.max(...vals, refV ?? 0, 1));
  // Real time on the axis: days with nothing recorded leave a gap instead of closing up.
  const t0 = Date.parse(ts[0]), t1 = Date.parse(ts.at(-1)!), X = (t: string) => L + ((Date.parse(t) - t0) / (t1 - t0)) * (W - L - R), Y = (v: number) => T + (1 - v / top) * (H - T - B);
  const step = Math.min(...ts.slice(1).map((t, i) => Date.parse(t) - Date.parse(ts[i])));
  const path = (s: Series) => { let d = "", last = 0; for (const p of s.points) { if (p.v == null) { last = 0; continue; } const t = Date.parse(p.t); d += `${last && t - last <= step * 1.6 ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.v).toFixed(1)}`; last = t; } return d; };
  const ticks = [0, top / 2, top], xt = ts.length <= (small ? 4 : 6) ? ts : [0, 1, 2, 3].map((i) => ts[Math.round((i / 3) * (ts.length - 1))]);
  const move = (e: PointerEvent) => { const b = (e.currentTarget as Element).getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W; let best = 0; ts.forEach((t, i) => { if (Math.abs(X(t) - px) < Math.abs(X(ts[best]) - px)) best = i; }); setAt(best); };
  const day = ts[cur], replay = ts.length > 2;

  return <figure class="g-line">
    <p class="line-read" aria-live="polite"><b>{date(c, day)}</b>{series.map((s, i) => { const p = s.points.find((p) => p.t === day); return <span key={s.name}>{series.length > 1 && <i class="key" style={{ background: `var(--chart-${i + 1})` }} />}{series.length > 1 && `${s.name} `}{show(c, x, p?.v)}{p?.n != null && x && ofN(c, x, p.v, p.n, p.of) ? <small> ({ofN(c, x, p.v, p.n, p.of)})</small> : null}</span>; })}</p>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.name).join(", ")} onPointerMove={move} onPointerDown={move}>
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} class="grid" /><text x={L - 8} y={Y(v) + 5} text-anchor="end">{show(c, x, v)}</text></g>)}
      {xt.filter((t, i) => i === 0 || i === xt.length - 1 || X(t) - X(xt[i - 1]) > 62 && X(xt.at(-1)!) - X(t) > 62).map((t, i, l) => <text key={t} x={X(t)} y={H - 7} text-anchor={i === 0 ? "start" : i === l.length - 1 ? "end" : "middle"}>{date(c, t)}</text>)}
      {refV != null && refV <= top && <line x1={L} x2={W - R} y1={Y(refV)} y2={Y(refV)} class="refline" />}
      {series.map((s, i) => <path key={s.name} d={path(replay && at != null ? { ...s, points: s.points.filter((p) => p.t <= day) } : s)} style={{ stroke: `var(--chart-${i + 1})` }} />)}
      <line x1={X(day)} x2={X(day)} y1={T} y2={H - B} class="cross" />
      {series.map((s, i) => { const p = s.points.find((p) => p.t === day); return p?.v != null && <circle key={s.name} cx={X(day)} cy={Y(p.v)} r="6" style={{ fill: `var(--chart-${i + 1})` }} />; })}
    </svg>
    {replay && <div class="replay"><button type="button" onClick={() => { if (play) return setPlay(false); if (cur >= ts.length - 1) setAt(0); setPlay(true); }}>{play ? c.s.answer.pause : c.s.answer.replay}</button><input type="range" min="0" max={ts.length - 1} value={cur} aria-label={c.s.answer.replayDay} aria-valuetext={date(c, day)} onInput={(e) => { setPlay(false); setAt(+e.currentTarget.value); }} /><span class="num">{fill(c.s.answer.dayOf, { a: cur + 1, b: ts.length })}</span></div>}
    {refV != null && refName && <p class="ref-key"><i />{fill(c.s.answer.refLine, { ref: refName.charAt(0).toUpperCase() + refName.slice(1), v: show(c, x, refV) })}</p>}
  </figure>;
}

const SHAPE: Record<string, string> = { LOW: "M-8 -7H8L0 8Z", HIGH: "", worse: "M-8 -7H8L0 8Z" };
const km = (la1: number, lo1: number, la2: number, lo2: number) => { const r = Math.PI / 180, h = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
/** Few enough areas to hold their figures: the same filled map as on Home and in the reports. Clinics, communities and longer lists stay pins. */
export function PlaceMap(p: { c: Ctx; x: MeasureInfo; rows: Row[]; dim: string; onOpen?: (key: string) => void }) {
  const { c, x, rows, dim: by, onOpen } = p, box = useRef<HTMLDivElement>(null), [W, setW] = useState(0), l = c.m.places[by] ?? {}, t = c.s.answer;
  useEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setW(Math.floor(e.clientWidth))); o.observe(e); return () => o.disconnect(); }, []);
  const pins = rows.filter((r) => l[r.key]?.at && r.label !== c.s.none); if (c.small || !pins.length) return null; // no positions for partners, so no map either
  if (pins.length > 24 || /facility|community|locality/.test(by)) return <PinMap c={c} x={x} rows={rows} dim={by} />;
  const top = Math.max(...pins.map((r) => r.value ?? 0)), judged = pins.some((r) => r.band), shade = (v: number | null) => v == null || !top ? "" : `shade-${Math.max(1, Math.ceil((v / top) * 4))}`, ups = c.m.dims.filter((d) => d.role === "place" && !d.coded).map((d) => d.key), up = by === ups[0] ? "" : ups[0];
  const svg = W ? areasSvg({ width: W, title: `${mLabel(c, x)}, ${dLabel(c, dim(c.m, by)!)}`, places: pins.map((r) => { const v = r.value == null ? "–" : show(c, x, r.value), said = r.band ? c.s.bands[r.band] : r.said, pair = ofN(c, x, r.value, r.n, r.of); return { name: r.label, group: up ? l[r.key].in?.[up] : undefined, at: l[r.key].at, status: r.band ?? shade(r.value), value: v, href: "#/ask/" + encodeURIComponent(r.key), label: fill(t.openArea, { place: r.label, v: [v, pair, said].filter(Boolean).join(", ") }) }; }) }) : "";
  const press = (e: MouseEvent) => { const a = (e.target as Element).closest("a"); if (!a) return; e.preventDefault(); onOpen?.(decodeURIComponent(a.getAttribute("href")!.slice(6))); };
  const kinds = [...new Set(pins.map((r) => r.band).filter(Boolean))] as string[];
  return <figure class="g-areas"><div ref={box} onClick={press} dangerouslySetInnerHTML={{ __html: svg }} />{kinds.length > 0 && <p class="g-legend">{kinds.map((k) => <Band key={k} c={c} band={k} />)}</p>}<p class="fine">{t.areaNote}{!judged && ` ${t.shades}`}</p><Beside c={c} rows={rows} /></figure>;
}
export function PinMap({ c, x, rows, dim }: { c: Ctx; x: MeasureInfo; rows: Row[]; dim: string }) {
  const m: Model = c.m, pins = rows.flatMap((r) => { const at = m.places[dim]?.[r.key]?.at; return at && r.value != null ? [{ ...r, la: at[0], lo: at[1] }] : []; });
  const [sel, setSel] = useState<string | null>(null); if (!pins.length) return null;
  const small = innerWidth < 640, W = small ? 340 : 600, H = small ? 320 : 420, P = 40, las = pins.map((p) => p.la), los = pins.map((p) => p.lo), mla = (Math.min(...las) + Math.max(...las)) / 2, mlo = (Math.min(...los) + Math.max(...los)) / 2, k = Math.cos((mla * Math.PI) / 180);
  const sp = Math.max((Math.max(...los) - Math.min(...los)) * k / (W - 2 * P), (Math.max(...las) - Math.min(...las)) / (H - 2 * P), 1e-5);
  const X = (lo: number) => W / 2 + ((lo - mlo) * k) / sp, Y = (la: number) => H / 2 - (la - mla) / sp;
  const top = Math.max(...pins.map((p) => p.value!)), shareish = x.format === "percent", size = (v: number) => shareish ? 9 : 5 + 15 * Math.sqrt(Math.max(0, v) / (top || 1));
  const wide = km(mla, mlo, mla, mlo + (W * sp) / k), bar = [1, 2, 5, 10, 20, 50, 100, 200, 500].filter((d) => d < wide / 3).at(-1) ?? 1;
  const cur = pins.find((p) => p.key === sel), kinds = [...new Set(pins.map((p) => p.band ?? p.verdict).filter(Boolean))] as string[];
  const near = (e: PointerEvent) => { const b = (e.currentTarget as Element).getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W, py = ((e.clientY - b.top) / b.height) * H; const q = pins.reduce((a, p) => ((X(p.lo) - px) ** 2 + (Y(p.la) - py) ** 2 < (X(a.lo) - px) ** 2 + (Y(a.la) - py) ** 2 ? p : a)); setSel(q.key); };
  // Name the few that matter; drop a name that would sit on another.
  const taken: [number, number][] = []; const named = pins.slice(0, 14).filter((p) => { const q: [number, number] = [X(p.lo), Y(p.la)]; if (p.key === sel) return false; if (taken.length >= (small ? 5 : 8) || taken.some((t) => Math.abs(t[0] - q[0]) < 120 && Math.abs(t[1] - q[1]) < 26)) return false; taken.push(q); return true; });
  const mark = (p: (typeof pins)[number]) => { const kind = p.band ?? p.verdict, cls = `g-pin k-${(kind ?? "plain").replace(/ /g, "-")}`, r = size(p.value!); return SHAPE[kind ?? ""] ? <path class={cls} d={SHAPE[kind!]} transform={`translate(${X(p.lo)} ${Y(p.la)}) scale(${r / 8})`} /> : <circle class={cls} cx={X(p.lo)} cy={Y(p.la)} r={r} />; };
  return <figure class="g-map">
    <p class="line-read" aria-live="polite">{cur ? <><b>{cur.label}</b><span>{show(c, x, cur.value)} {ofN(c, x, cur.value, cur.n, cur.of) && <small>({ofN(c, x, cur.value, cur.n, cur.of)})</small>}</span><Band c={c} band={cur.band} />{!cur.band && <Vs c={c} v={cur.verdict} said={cur.said} />}</> : c.s.answer.tapPin}</p>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.s.answer.map} onPointerDown={near}>
      <rect width={W} height={H} class="land" />
      {[...pins].reverse().map((p) => <g key={p.key}>{mark(p)}</g>)}
      {named.map((p) => <text key={p.key} x={X(p.lo) + (X(p.lo) > W - 140 ? -14 : 14)} y={Y(p.la) + 5} text-anchor={X(p.lo) > W - 140 ? "end" : "start"}>{p.label}</text>)}
      {cur && <><circle cx={X(cur.lo)} cy={Y(cur.la)} r={size(cur.value!) + 6} class="ring" /><text class="sel" x={X(cur.lo) + (X(cur.lo) > W - 140 ? -20 : 20)} y={Y(cur.la) + 5} text-anchor={X(cur.lo) > W - 140 ? "end" : "start"}>{cur.label}</text></>}
      <g transform={`translate(18 ${H - 18})`} class="scale"><path d={`M0 -5V0H${(bar / wide) * W}V-5`} /><text x={(bar / wide) * W + 8} y="2">{bar} km</text></g>
    </svg>
    {kinds.length > 0 && <p class="g-legend">{kinds.map((k) => <span key={k}><svg width="16" height="16" viewBox="-9 -9 18 18" aria-hidden="true">{SHAPE[k] ? <path class={`g-pin k-${k.replace(/ /g, "-")}`} d={SHAPE[k]} /> : <circle class={`g-pin k-${k.replace(/ /g, "-")}`} r="7.5" />}</svg>{c.s.bands[k] ?? cap(fill(c.s.verdict[k], { d: "" }).trim())}</span>)}</p>}
    <p class="fine">{c.s.answer.mapNote}{!shareish && ` ${c.s.answer.mapSize}`}</p>
  </figure>;
}
export const highLine = (c: Ctx) => fill(c.s.answer.pct, { n: Math.round(limits.high * 100) });
