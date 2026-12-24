import { useEffect, useState } from "react";
import type { Model } from "./model";
// @ts-ignore plain JavaScript, shared with the catalogue
import { percent } from "../../../../app/catalogue/figures.mjs";

export const nf = new Intl.NumberFormat("en-GB");
export function fmt(v: number | null, format: string) {
  if (v == null || Number.isNaN(v)) return "No value";
  if (format === "percent") return percent(v, "No value");
  if (format === "duration") return `${v < 100 ? +v.toFixed(1) : nf.format(Math.round(v))} min`;
  return Number.isInteger(v) ? nf.format(v) : nf.format(+v.toFixed(v < 100 ? 1 : 0));
}
/** Ends a sentence once, whether or not the words already did. */
export const dot = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
export function useAsync<T>(f: () => Promise<T>, deps: any[]) {
  const [s, set] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  useEffect(() => {
    let live = true; set((p) => ({ data: p.data, loading: true }));
    f().then((data) => live && set({ data, loading: false }), (error) => live && set({ error, loading: false }));
    return () => { live = false; };
  }, deps); // eslint-disable-line
  return s;
}

/** The most useful ways to split come first: those the ready reports use most. With one campaign chosen, splitting by campaign says nothing. */
export function bestDims(m: Model, ks: string[], campaign: string) {
  const n: Record<string, number> = {}; for (const r of m.reports) for (const s of r.sections) { const q = s.query as any; for (const k of [q?.dimension, q?.by]) if (k) n[k] = (n[k] ?? 0) + 1; }
  return ks.filter((k) => !m.dims[k]?.sensitive && !(campaign && /^(area_)?campaign(_type)?$/.test(k))).sort((a, b) => (n[b] ?? 0) - (n[a] ?? 0));
}
