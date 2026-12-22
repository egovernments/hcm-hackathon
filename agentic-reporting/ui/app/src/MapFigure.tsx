import { useContext, useMemo } from "react";
import { feature } from "topojson-client";
import world from "world-atlas/countries-50m.json";
import { band, BANDS, cap, dLabel, extrasFor, fmt, human, isCoverage, low, mLabel, mergeFilters, usePack, recordsIn, useSection, type Band } from "./lib";
import { MAP_H, MapRoom, Paper, type BlockProps } from "./Blocks";
import type { Data } from "./types";

const SHARES = ["None", "Under 20%", "20% to under 50%", "50% or more"];
const lands = (feature(world as any, (world as any).objects.countries) as any).features as { properties: { name: string }; geometry: { type: string; coordinates: any } }[];

/* Pins sit at the middle of each place, worked out from many records. No single home is ever drawn. */
export default function MapFigure({ section, spec, data, onFocus, live }: BlockProps) {
  const pack = usePack(); const d = data.result as Data, q = section.query, dim = q.label ?? q.color ?? "ward", tagged = !!q.label && !section.mapMeasure;
  const mk = section.mapMeasure, m = pack.measures.get(mk ?? "");
  const joined = useSection(mk ? mergeFilters({ kind: "breakdown", dimension: dim, measure: mk, limit: 500 }, q.filters ?? []) : {}, spec.filters, !!mk, false, mk ? extrasFor(pack, { show: "map", query: { kind: "breakdown", dimension: dim, measure: mk } }) : []);
  const vals = useMemo(() => { const r = joined.result; if (!r?.ok) return null; const vi = r.columns.findIndex((c) => c.role === "measure"); return new Map(r.rows.map((x) => [String(x[0] ?? "(none)"), [x[vi] as number, recordsIn(r, x)]])); }, [joined.result]);
  const narrow = useContext(Paper), W = narrow || (spec.orientation === "landscape" ? 995 : 666), room = useContext(MapRoom), H = narrow ? 320 : room || MAP_H;
  const pts = d.rows.filter((r) => r[0] !== "(none)" && r[0] !== null).map((r) => ({ name: String(r[0]), lat: Number(r[1]), lon: Number(r[2]), n: Number(r[3]), tag: r[4] === null || r[4] === undefined ? null : String(r[4]) }));
  // The shares worth checking come as bands of their own, from none to half or more: one colour, darker for more.
  const share = (t: string | null) => /^check_share_band/.test(q.color ?? "") && t ? SHARES.indexOf(t) : -1, shared = tagged && pts.some((p) => share(p.tag) >= 0);
  const isBand = (t: string | null): t is Band => !!t && BANDS.includes(t.toUpperCase() as Band), mixed = tagged && pts.filter((p) => !p.tag).length;
  if (!pts.length) return <div className="empty"><strong>Nothing to pin.</strong> None of these records has a map position.</div>;
  const lat = pts.map((p) => p.lat), lon = pts.map((p) => p.lon);
  const cx = (Math.min(...lon) + Math.max(...lon)) / 2, cy = (Math.min(...lat) + Math.max(...lat)) / 2, kx = Math.cos(cy * Math.PI / 180);
  const s = Math.min((W - 150) / Math.max(.05, (Math.max(...lon) - Math.min(...lon)) * kx), (H - 70) / Math.max(.05, Math.max(...lat) - Math.min(...lat)));
  const X = (o: number) => W / 2 + (o - cx) * kx * s, Y = (a: number) => H / 2 - (a - cy) * s;
  const box = [cx - W / 2 / s / kx - 1, cy - H / 2 / s - 1, cx + W / 2 / s / kx + 1, cy + H / 2 / s + 1];
  const path = lands.map((f) => {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    let o = ""; for (const p of polys) for (const ring of p) { if (!ring.some(([a, b]: number[]) => a > box[0] && a < box[2] && b > box[1] && b < box[3]) && !(ring.length > 40 && inside(ring, cx, cy))) continue; o += "M" + ring.map(([a, b]: number[]) => `${X(a).toFixed(1)} ${Y(b).toFixed(1)}`).join("L") + "Z"; }
    return o ? { n: f.properties.name, o } : null;
  }).filter((x): x is { n: string; o: string } => !!x);
  const cov = mk ? isCoverage(pack, mk) : tagged && pts.some((p) => isBand(p.tag)), high = pack.highLine;
  const nums = vals ? [...vals.values()].map((v) => v[0]).filter((v) => typeof v === "number") : [], lo = Math.min(...nums), hi = Math.max(...nums);
  const shade = (v: number | null | undefined) => v === undefined || v === null ? "var(--chart-other)" : `var(--seq-${2 + Math.min(3, Math.floor((v - lo) / ((hi - lo) || 1) * 4))})`;
  const maxN = Math.max(...pts.map((p) => p.n));
  const worst = new Set(tagged ? pts.filter((p) => p.tag?.toUpperCase() === "LOW" || share(p.tag) >= 2).slice(0, 8).map((p) => p.name) : vals ? [...pts].sort((a, b) => { const s = m?.good === "down" ? -1 : 1; return s * ((vals.get(a.name)?.[0] ?? 9e9 * s) - (vals.get(b.name)?.[0] ?? 9e9 * s)); }).slice(0, 6).map((p) => p.name) : d.cell ? [] : pts.slice(0, 6).map((p) => p.name));
  // Name the worst places, but only where the name touches no other pin or name. The rest are in the table and the tooltip.
  const names: { t: string; x: number; y: number }[] = [], boxes: number[][] = [];
  for (const p of pts.filter((p) => worst.has(p.name))) {
    const t = human(p.name), w = t.length * 5.9 + 6, x = X(p.lon), y = Y(p.lat);
    for (const [cx, cy] of [[x, y + 12], [x + w / 2 + 11, y - 13], [x - w / 2 - 11, y - 13]]) {
      const bx = [cx - w / 2, cy - 10, cx + w / 2, cy + 3], hit = (o: number[]) => bx[0] < o[2] && o[0] < bx[2] && bx[1] < o[3] && o[1] < bx[3];
      if (bx[0] < 2 || bx[2] > W - 2 || bx[3] > H - 2 || boxes.some(hit) || pts.some((o) => o !== p && hit([X(o.lon) - 10, Y(o.lat) - 30, X(o.lon) + 10, Y(o.lat)]))) continue;
      boxes.push(bx); names.push({ t, x: cx, y: cy }); break;
    }
  }
  const pin = (p: typeof pts[0]) => {
    const v = vals?.get(p.name), b: Band | null = tagged ? isBand(p.tag) ? p.tag!.toUpperCase() as Band : null : cov ? band(v?.[0] ?? null, v?.[1] ?? 0, high) : null, r = pts.length > 60 ? 5 : 6 + 4 * Math.sqrt(p.n / maxN);
    const label = `${human(p.name)}: ${v && mk ? `${mLabel(pack, mk)} ${fmt(v[0], m)}` : p.tag ?? (tagged ? "different in each cycle" : `${fmt(p.n)} map positions recorded`)}`;
    return <g key={p.name} className="pin" transform={`translate(${X(p.lon)} ${Y(p.lat)})`} onClick={live && mk ? (e) => { e.stopPropagation(); onFocus?.({ measure: mk, value: v?.[0], group: { dimension: dim, value: p.name } }); } : undefined}>
      <title>{label}</title>
      <path d={`M0 0C${-r * .5} ${-r * .9} ${-r} ${-r * 1.3} ${-r} ${-r * 2}A${r} ${r} 0 1 1 ${r} ${-r * 2}C${r} ${-r * 1.3} ${r * .5} ${-r * .9} 0 0Z`} fill={b ? `var(--status-${b.toLowerCase().replace(/ /g, "-")}-mark)` : mk ? shade(v?.[0]) : share(p.tag) >= 0 ? `var(--seq-${2 + share(p.tag)})` : tagged ? "var(--chart-other)" : "var(--chart-1)"} stroke="var(--surface)" strokeWidth="1.5" />
      {b === "LOW" ? <path d={`M${-r * .55} ${-r * 2.35}H${r * .55}L0 ${-r * 1.45}Z`} fill="var(--surface)" /> : b === "MODERATE" ? <><circle cy={-r * 2} r={r * .5} fill="none" stroke="var(--surface)" strokeWidth="1.5" /><path d={`M0 ${-r * 2.5}A${r * .5} ${r * .5} 0 0 1 0 ${-r * 1.5}Z`} fill="var(--surface)" /></> : b === "HIGH" || !b ? <circle cy={-r * 2} r={r * .42} fill="var(--surface)" /> : <path d={`M${-r * .5} ${-r * 2}H${r * .5}`} stroke="var(--surface)" strokeWidth="2.5" />}
    </g>;
  };
  // Where pins overlap the worst lies on top, so it is always seen.
  const rank = (p: typeof pts[0]) => { if (shared) return share(p.tag); const v = vals?.get(p.name), t = tagged ? p.tag?.toUpperCase() : cov ? band(v?.[0] ?? null, v?.[1] ?? 0, high) : ""; return t ? ["HIGH", "MODERATE", "LOW"].indexOf(t) : mk && v ? (m?.good === "down" ? 1 : -1) * v[0] : 0; };
  return (
    <figure className="map">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${section.title}. Map of ${pts.length} places.`}>
        <defs><clipPath id={"c" + section.id}><rect width={W} height={H} /></clipPath></defs>
        <g clipPath={`url(#c${section.id})`}><rect width={W} height={H} fill="var(--surface-sunk)" />
          {path.map((p) => <path key={p.n} d={p.o} fill="var(--surface-2)" stroke="var(--border-control)" strokeWidth=".8" />)}
          {[...pts].sort((a, b) => rank(a) - rank(b) || b.lat - a.lat).map(pin)}{names.map((n) => <text key={n.t} x={n.x} y={n.y} textAnchor="middle" className="pin-name">{n.t}</text>)}</g>
      </svg>
      <figcaption>
        {d.cell ? `Each pin is a square about ${fmt(Math.round(d.cell * 111))} km wide, never one home; bigger pins hold more.` : `One pin for each ${low(dLabel(pack, dim))}, at the average position of its records.`} {d.hidden ? `${fmt(d.hidden)} ${d.hidden === 1 ? "position" : "positions"} left out, because fewer than 5 were close together. ` : ""}{cov ? <span className="legend">{BANDS.filter((b) => pts.some((p) => (tagged ? p.tag?.toUpperCase() : band(vals?.get(p.name)?.[0] ?? null, vals?.get(p.name)?.[1] ?? 0, high)) === b)).map((b) => <span key={b}><span className="status-shape" data-status={b} /> {cap(b.toLowerCase())}</span>)}</span>
          : shared ? <span className="legend">{SHARES.map((t, i) => pts.some((p) => share(p.tag) === i) && <span key={t}><i style={{ background: `var(--seq-${2 + i})` }} /> {t}</span>)}{pts.some((p) => share(p.tag) < 0) && <span><i style={{ background: "var(--chart-other)" }} /> {pts.filter((p) => share(p.tag) < 0).every((p) => p.tag === "Not checked") ? "Not checked in these dates" : "Not known"}</span>}</span>
          : mk && nums.length ? <span className="legend"><span>{mLabel(pack, mk)}: {fmt(lo, m)}</span>{[2, 3, 4, 5].map((i) => <i key={i} style={{ background: `var(--seq-${i})`, margin: 0 }} />)}<span>{fmt(hi, m)}</span></span> : null} {mixed ? `${mixed} in grey had a different status in each cycle: limit the map to one cycle to see it. ` : ""}Outline: Natural Earth.
      </figcaption>
    </figure>
  );
}
function inside(r: number[][], x: number, y: number) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; }
