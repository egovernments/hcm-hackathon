/* A bridge draft as a report of ours, and the same dashboard again later without losing the
   person's own words. No screen code here, so tests run it as it is. */
import type { Section, Spec, SuppliedData } from "../types";
import { HEADING, onlyThere, plain, TAB } from "./plain.ts";

export type Change = { part: string; words: string };
export type Changes = { kept: Change[]; changed: Change[]; lost: Change[] };
/** What a measure means where it came from. Travels with the part, so it survives saving and borrowing. */
export type Meaning = { label: string; plain?: string; words?: string; sql?: string; dialect?: string; format?: string; adds?: string; certified?: string; warning?: string; dataset?: string };
export type Given = SuppliedData & { measures?: Record<string, Meaning>; limits?: string[]; /** Columns whose filters limit these figures; null: one nobody could place. Missing: not known. Exactly as the bridge says it: the sharing service decides by it who may read the part. */ limitedBy?: (string | null)[]; readBy?: string | Reader; dashboard?: string; withheld?: boolean };
/** Who read the figures. The share service writes this on saving, whatever the browser says; before that it is only the person's id. */
export type Reader = { id: string; area: string; role: string; campaigns?: string[] };
/** `origin` ties a part to the chart it came from, so an update finds it whatever it is called now. */
export type Part = Section & { origin?: string; why?: string; data?: Given; hiddenForYou?: string };
type Was = Pick<Section, "title" | "show" | "query"> & { note: string; text: string; brought: boolean };
export type Draft = { dashboard: string; title: string; url: string; changedAt: string; readAt: string; key: string; id: string; by: string; expiresAt: string; changes: Changes; was: Record<string, Was>; head: Pick<Spec, "title" | "subtitle" | "campaign" | "filters">; state: unknown };

const ROWS = 500;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Links come from outside. Only web addresses are ever made clickable. */
export const webLink = (v: unknown): string => { try { const u = new URL(str(v)); return u.protocol === "http:" || u.protocol === "https:" ? u.href : ""; } catch { return ""; } };
export const draftOf = (s: Spec): Draft | null => { const d = s.draft as Draft | undefined; return d?.dashboard && d.was && d.changes ? d : null; };
/** Since when a change of the dashboard is news for this report: since it began to read it, so a change while it was reading counts too. The bridge compares Superset's times as text: UTC without a Z. */
export const newsSince = (d?: Pick<Draft, "changedAt" | "readAt"> | null): string => d?.changedAt ? (d.readAt || d.changedAt).replace(/Z$/, "") : "";
const listOf = (v: any): Change[] => (Array.isArray(v) ? v : []).filter((x) => x?.words).map((x) => ({ part: str(x.part), words: str(x.words) }));
const wordsOf = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v));

export function fromModel(m: any, readBy: string): Spec & { sections: Part[] } {
  const src = m.provenance?.source ?? {}, link = (m.links ?? []).find((l: any) => l.rel === "original") ?? {};
  const title = str(link.title) || str(m.title) || "a dashboard", url = webLink(link.href ?? src.url), readAt = str(m.provenance?.readAt);
  const defs = new Map<string, any>((m.measures ?? []).map((x: any) => [x.id, x])), sets = new Map<string, any>((m.datasets ?? []).map((x: any) => [x.id, x]));
  const changes: Changes = { kept: listOf(m.changes?.kept), changed: listOf(m.changes?.changed), lost: listOf(m.changes?.lost) };
  // The draft's owner, as Superset knows them. Superset itself may have been read with a shared account.
  readBy = str(m.draft?.person).split(".").slice(1).join(".") || readBy;
  const was: Draft["was"] = {}, sections: Part[] = [];
  for (const s of m.sections) {
    const origin = str(s.id); // the bridge gives the same chart the same id every time
    // A chart that couldn't come across keeps its place on the page and says so. Dropping it would look as if it had never been there.
    const absent = s.fidelity === "not_carried";
    if (absent && !changes.lost.some((x) => x.part === s.title)) changes.lost.push({ part: str(s.title), words: str(s.why) || "Left out." });
    const brought = !absent && !!s.data?.columns?.length && (s.answerable === false || !s.query?.kind);
    const part: Part = { id: str(s.id), origin, title: str(s.title), note: str(s.note), show: s.show, query: brought ? {} : s.query ?? {}, ...(str(s.text).trim() ? { text: str(s.text) } : {}) };
    // A tab or heading with nothing under it: say what it is, so no reader takes it for something unfinished.
    if (part.show === "text" && !part.text && !brought) part.text = /^tab_/.test(origin) ? TAB : HEADING;
    if (absent) { part.show = "text"; part.query = {}; part.text = `This chart is only on the Superset dashboard. It isn’t in this report${s.why ? `: ${str(s.why).replace(/\.$/, "")}` : ""}. Open the dashboard to see it.`; }
    if (s.kind === "conclusion") part.block = "conclusion";
    if (s.kind === "issues") part.block = "issues";
    if (s.mapMeasure && !brought) part.mapMeasure = s.mapMeasure;
    // Words from the dashboard, and the conclusion drafted from it, can quote figures partners don't get. The person can untick this.
    if (part.show === "text" && str(s.text).trim()) part.internalOnly = true;
    if (s.internalOnly !== undefined) part.internalOnly = s.internalOnly;
    if (s.source) part.source = { system: str(s.source.system), ref: s.source.ref, ...(webLink(s.source.url) ? { url: webLink(s.source.url) } : {}) };
    if (s.why) part.why = str(s.why);
    if (brought) {
      if (part.show === "text") part.show = "table";
      const measures: Record<string, Meaning> = {};
      for (const c of s.data.columns) {
        const d = defs.get(c.key); if (c.kind !== "measure") continue;
        measures[c.key] = { label: str(d?.label) || str(c.label) || c.key, format: c.format ?? d?.format, adds: d?.adds, ...(d?.plain ? { plain: d.plain } : {}), ...(d?.formula?.words ? { words: d.formula.words } : {}), ...(d?.formula?.sql ? { sql: d.formula.sql, dialect: d.formula.dialect } : {}), ...(d?.certified?.by ? { certified: d.certified.by } : {}), ...(d?.warning ? { warning: d.warning } : {}), ...(d?.dataset ? { dataset: str(sets.get(d.dataset)?.label) || d.dataset } : {}) };
      }
      const limits = (m.controls ?? []).filter((c: any) => c.default !== undefined && c.default !== null && (!c.appliesTo || c.appliesTo.includes("*") || c.appliesTo.includes(s.id))).map((c: any) => `${c.label}: ${wordsOf(c.default)}`);
      part.data = { columns: s.data.columns, rows: s.data.rows.slice(0, ROWS), asOf: str(s.data.asOf) || readAt, cut: !!s.data.cut || s.data.rows.length > ROWS, from: str(s.data.from) || "superset", measures, limits, ...(Array.isArray(s.data.limitedBy) ? { limitedBy: s.data.limitedBy } : {}), readBy, dashboard: title };
    }
    if (onlyThere(part)) continue;
    const p = plain(part);
    was[origin] = { title: p.title, note: p.note ?? "", text: p.text ?? "", show: p.show, query: structuredClone(p.query), brought };
    sections.push(p);
  }
  // The campaign in the header is also the report's own choice, so the page, the side panel and any part added later agree.
  const campaign = str(m.campaign), filters = m.filters ?? [], limited = filters.some((f: any) => f.dimension === "campaign");
  const head = { title: str(m.title) || title, subtitle: str(m.subtitle), campaign, filters: campaign && !limited ? [{ dimension: "campaign", op: "eq", value: campaign }, ...filters] : filters };
  const draft: Draft = { dashboard: String(src.ref?.dashboard ?? src.ref?.uuid ?? ""), title, url, changedAt: str(src.changedAt), readAt, key: str(m.draft?.id) || `${src.ref?.dashboard}-${readAt}`, id: str(m.draft?.id), by: readBy, expiresAt: str(m.draft?.expiresAt), changes, was, head, state: m.native?.superset?.state ?? null };
  return { id: "", ...head, audience: m.audience === "partner" ? "partner" : "internal", sections, theme: str(m.theme) || "ministry", createdBy: "", createdAt: "", draft };
}

export type Merged = { spec: Spec; added: string[]; removed: string[]; mine: string[]; gone: string[] };
/** The dashboard as it is now, worked into the report as the person has it. Anything they changed stays: their words, their drawing,
    their question, their order, the parts they took out and the parts they put in. Figures are always the new ones. */
export function update(now: Spec, next: Spec, uid: () => string): Merged {
  const old = draftOf(now)!, fresh = draftOf(next)!, coming = new Map((next.sections as Part[]).map((s) => [s.origin!, s]));
  const added: string[] = [], removed: string[] = [], mine: string[] = [], gone: string[] = [], out: Part[] = [], here = new Set<string>(), left = new Set<string>();
  for (const s of now.sections as Part[]) {
    const was = s.origin ? old.was[s.origin] : undefined, n = s.origin ? coming.get(s.origin) : undefined;
    if (!was) { out.push(s); continue; }
    here.add(s.origin!);
    const own = { title: s.title !== was.title, note: (s.note ?? "") !== was.note, text: (s.text ?? "") !== was.text, show: s.show !== was.show, query: !same(s.query, was.query) }, touched = Object.values(own).some(Boolean);
    if (!n) { if (touched) { gone.push(s.title); out.push(s); } else { removed.push(s.title); left.add(s.origin!); } continue; }
    if (own.title || own.note || own.text) mine.push(s.title);
    // Their own question on our data stays theirs. A part that brought its figures always takes the new ones.
    const { data: _d, query: _q, why: _w, source: _s, mapMeasure: _m, hiddenForYou: _h, ...rest } = s, keepQuery = own.query && !s.data;
    out.push({ ...rest, title: own.title ? s.title : n.title, note: own.note ? s.note : n.note, ...(own.text || n.text !== undefined ? { text: own.text ? s.text : n.text } : { text: undefined }), show: own.show ? s.show : n.show, ...(keepQuery ? { query: s.query, mapMeasure: s.mapMeasure, source: s.source } : { query: n.query, source: n.source, ...(n.data ? { data: n.data, internalOnly: s.data ? s.internalOnly : n.internalOnly ?? true } : {}), ...(n.mapMeasure ? { mapMeasure: n.mapMeasure } : {}), ...(n.why ? { why: n.why } : {}) }) });
  }
  // New charts go after the one they follow on the dashboard. A part the person took out stays out.
  let after: string | null = null;
  for (const n of next.sections as Part[]) {
    if (!here.has(n.origin!) && !old.was[n.origin!]) {
      const i = after ? out.findLastIndex((s) => s.origin === after) : -1; out.splice(i + 1, 0, { ...n, id: uid(), ...(n.data ? { internalOnly: n.internalOnly ?? true } : {}) }); added.push(n.title); here.add(n.origin!);
    }
    if (here.has(n.origin!)) after = n.origin!;
  }
  // Parts the person took out are remembered, so they stay out. Charts that left the dashboard are not: if one returns, so does its part.
  const was = { ...old.was, ...fresh.was }; for (const k of left) if (!coming.has(k)) delete was[k];
  const head = <K extends keyof Draft["head"]>(k: K): Spec[K] => (same(now[k], old.head[k]) ? next[k] : now[k]);
  return { spec: { ...now, title: head("title"), subtitle: head("subtitle"), campaign: head("campaign"), filters: head("filters"), sections: out, draft: { ...fresh, was } }, added, removed, mine, gone };
}
/** May this person see figures read with that person's access? Only if their own area holds the other's, and never in a partner version:
    nobody can check these for small counts. The share service enforces the same rule; this keeps the page in step when the person changes. */
export function mayRead(viewer: { id: string; role: string; code: string | null }, readBy: string | Reader | undefined, areaOf: (id: string) => string | null | undefined): boolean {
  if (viewer.role === "partner" || !readBy) return false;
  const id = typeof readBy === "string" ? readBy : readBy.id; if (viewer.id === id) return true;
  const area = typeof readBy === "string" ? areaOf(id) : readBy.area === "*" ? null : readBy.area;
  if (area === undefined) return false;
  return !viewer.code || area === viewer.code || !!area?.startsWith(viewer.code + "|");
}
