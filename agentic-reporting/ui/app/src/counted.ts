// The editor's page shows the same count beside a target as the finished report (onevalue.mjs). Only what is drawn changes: the report itself keeps the measure its author chose.
import { useEffect, useMemo, useState } from "react";
import { definitions, small_counts } from "../../../services/export/config.json";
import { fetchData, mLabel } from "./lib";
import { counted, needed } from "./onevalue.mjs";
import type { Filter, Pack, Section } from "./types";

const formulas = { definitions, small_counts } as Parameters<typeof counted>[1]["formulas"], NONE: Record<string, number> = {}, MOST = 11; // the most measures a question may have beside the first (server/ask-many.mjs)
/** The parts as they are drawn. The right count stands there at once; the column for places with no target follows when the service says there is something in it. Partners get what they got. */
export function useCounted(sections: Section[], filters: Filter[], pack: Pack, partner: boolean): Section[] {
  const open = sections.filter((s) => !s.hidden && s.query), ask = partner ? [] : needed(open, pack.measures, formulas), all = filters.length ? filters : (open.find((s) => s.query.filters?.some((f) => f.dimension === "campaign"))?.query.filters ?? []).filter((f) => f.dimension === "campaign");
  const k = JSON.stringify([ask, all]), [got, set] = useState<{ k: string; some: Record<string, number> }>({ k: "", some: NONE });
  useEffect(() => {
    if (!ask.length) return; let live = true;
    Promise.all(ask.map(async (measure) => { const r = await fetchData({ kind: "value", measure, filters: all }); return [measure, r.ok ? Number(r.rows[0]?.[r.columns.findIndex((c) => c.key === measure)]) || 0 : 0] as const; })).then((l) => { if (live) set({ k, some: Object.fromEntries(l) }); });
    return () => { live = false; };
  }, [k]);
  const some = got.k === k ? got.some : NONE;
  return useMemo(() => {
    if (!ask.length) return sections; const l = new Map(counted(open, { has: pack.measures, label: (m) => mLabel(pack, m), some: (m) => some[m] ?? 0, formulas, most: MOST }).filter((s) => !s.added).map((s) => [s.id, s]));
    return sections.map((s) => l.get(s.id) ?? s);
  }, [sections, pack, k, some]);
}
