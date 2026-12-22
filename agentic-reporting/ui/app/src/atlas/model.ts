// The catalogue (plain words) laid over the pack (what really runs). Both are read at run time.
export type Avail = "now" | "needs-hackathon-data" | "idea" | string;
export type Field = { key: string; label: string; plain: string; type: string; sensitive: boolean; safe: boolean; now: boolean };
export type Entity = { key: string; label: string; plain: string; grain: string; group: string; icon: string; fields: Field[]; now: boolean; availability: Avail; source: Record<string, string | null>; hasTime: boolean; hasLocation: boolean };
export type Dim = { key: string; label: string; plain: string; entity: string; type: string; sensitive: boolean; safe: boolean; synonyms: string[] };
export type Measure = { key: string; label: string; plain: string; formula: string; entity: string; format: string; nature: string; safe: boolean; now: boolean; availability: Avail; synonyms: string[]; good: string; hint: string; types?: string[]; apart: string[]; groupBy: string[] };
export type Link = { from: string; to: string; type: string; plain: string };
export type Filter = { dimension: string; op: string; value: any };
export type Query = { kind: "value" | "breakdown" | "series" | "points" | "rows"; measure?: string; measures?: string[]; dimension?: string; by?: string; grain?: string; entity?: string; columns?: string[]; limit?: number; sort?: string; time?: any; filters?: Filter[] } & Record<string, any>;
export type Show = "kpi" | "bar" | "line" | "table" | "map" | "text";
export type Section = { id: string; title: string; note?: string; show: Show; query: Query | Record<string, never>; text?: string };
export type CatReport = { key: string; title: string; for: string[]; when: string; answers: string; sections: (Section & { availability?: string; needs?: string; partnerSafe?: boolean; campaignTypes?: string[] })[]; availability: Avail; decision?: string; rank?: number; campaignTypes?: string[]; origin?: string };
export type Spec = { id: string; title: string; subtitle: string; campaign: string; audience: "internal" | "partner"; filters: Filter[]; sections: Section[]; theme: string; createdBy: string; createdAt: string };
export type Model = { entities: Entity[]; byKey: Record<string, Entity>; dims: Record<string, Dim>; measures: Record<string, Measure>; links: Link[]; questions: { ask: string; report: string }[]; reports: CatReport[]; groups: string[]; hasCatalogue: boolean };
export type Explain = { ok: boolean; sql?: string; entities?: string[]; code?: string; error?: string; nearest?: string; key?: string };

export const TIME = "@time";
const words = (k: string) => { const s = k.replace(/_/g, " "); return s[0].toUpperCase() + s.slice(1); };

export function build(pack: any, cat: any): Model {
  const c = pack.catalogue, ce = new Map<string, any>((cat?.entities ?? []).map((e: any) => [e.key, e]));
  const packDims = new Map<string, any>(c.dimensions.map((d: any) => [d.key, d]));
  const packEnt = new Map<string, any>(c.entities.map((e: any) => [e.key, e]));
  const entities: Entity[] = [...new Set([...ce.keys(), ...packEnt.keys()])].map((key) => {
    const a = ce.get(key), p = packEnt.get(key);
    const listed: Field[] = (a?.fields ?? []).map((f: any) => ({ type: "text", plain: "", ...f, sensitive: !!f.sensitive, safe: f.partnerSafe === true, now: !!p && packDims.has(f.key) }));
    const extra: Field[] = c.dimensions.filter((d: any) => d.entity === key && !listed.some((f) => f.key === d.key))
      .map((d: any) => ({ key: d.key, label: d.label, plain: d.hint ?? "", type: d.type, sensitive: false, safe: !cat, now: true }));
    return {
      key, label: a?.label ?? words(key), plain: a?.plain ?? words(p?.grain ?? key), grain: a?.grain ?? p?.grain ?? "", group: a?.group ?? "Everything else",
      icon: a?.icon ?? "circle", fields: [...listed, ...extra], now: !!p, availability: p ? "now" : a?.availability ?? "idea", source: a?.source ?? {}, hasTime: !!p?.hasTime, hasLocation: !!p?.hasLocation,
    };
  });
  const byKey: Record<string, Entity> = Object.fromEntries(entities.map((e) => [e.key, e]));
  const field = (d: any): Field | undefined => byKey[d.entity]?.fields.find((f) => f.key === d.key) ?? entities.flatMap((e) => e.fields).find((f) => f.key === d.key);
  const dims = Object.fromEntries(c.dimensions.map((d: any) => { const f = field(d); return [d.key, { key: d.key, label: f?.label ?? d.label, plain: f?.plain || d.hint || "", entity: d.entity, type: d.type, sensitive: !!f?.sensitive, safe: cat ? f?.safe === true : true, synonyms: [...(d.synonyms ?? []), d.label] }]; }));
  const cm = new Map<string, any>((cat?.measures ?? []).map((m: any) => [m.key, m])), pm = new Map<string, any>(c.measures.map((m: any) => [m.key, m]));
  const measures = Object.fromEntries([...new Set([...cm.keys(), ...pm.keys()])].map((key) => {
    const a = cm.get(key), p = pm.get(key);
    return [key, { key, label: a?.label ?? p?.label ?? words(key), plain: a?.plain ?? p?.hint ?? "", formula: a?.formula ?? "", entity: p?.entity ?? a?.entity ?? "", format: p?.format ?? "number", nature: p?.nature ?? "", safe: cat ? a?.partnerSafe === true : true, now: !!p, availability: p ? "now" : a?.availability ?? "idea", synonyms: [...(p?.synonyms ?? []), p?.label ?? ""], good: a?.goodDirection ?? "none", hint: p?.hint ?? "", types: a?.campaignTypes, apart: a?.notConnected ?? [], groupBy: a?.groupBy ?? (p ? c.dimensions.filter((d: any) => d.type !== "time" && (d.entity === p.entity || d.alsoOn?.includes(p.entity) || packEnt.get(p.entity)?.reaches?.includes(d.entity))).map((d: any) => d.key) : []) }];
  }));
  const links = (cat?.links ?? []).filter((l: any) => byKey[l.from] && byKey[l.to]);
  return { entities, byKey, dims, measures, links, questions: cat?.questions ?? [], reports: cat?.reports ?? [], groups: [...new Set([...entities.filter((e) => e.now), ...entities].map((e) => e.group))], hasCatalogue: !!cat };
}

export const dimsOf = (m: Model, e: string) => [...new Set([...Object.values(m.dims).filter((d) => d.entity === e).map((d) => d.key), ...(m.byKey[e]?.fields ?? []).filter((f) => f.now).map((f) => f.key)])].map((k) => m.dims[k]).filter((d) => d && d.type !== "time");
export const measuresOf = (m: Model, e: string) => Object.values(m.measures).filter((x) => x.entity === e && x.now);
/** The measure that best stands for a thing: its plain count. */
export const baseMeasure = (m: Model, e: string) => { const ms = measuresOf(m, e); return ms.find((x) => x.key === e) ?? ms.find((x) => x.nature === "adds") ?? ms[0]; };
/** Everything a thing's plain count can be split by. */
export const splitsOf = (m: Model, e: string) => (baseMeasure(m, e)?.groupBy ?? []).filter((d) => m.dims[d] && m.dims[d].type !== "time");
/** Things that can be shown together with this one: either can be split by a detail of the other. */
export const fitsWith = (m: Model, e: string) => m.entities.filter((x) => x.now && x.key !== e && (splitsOf(m, e).some((d) => m.dims[d].entity === x.key) || splitsOf(m, x.key).some((d) => m.dims[d].entity === e))).map((x) => x.key);
/** Whether a ready report draws on this thing. */
export const uses = (r: CatReport, m: Model, e: string) => r.sections.some((s) => { const q: any = s.query ?? {}, x = m.byKey[e]; return (x && !x.now && !!s.needs?.toLowerCase().includes(x.label.toLowerCase())) || q.entity === e || [q.measure, ...(q.measures ?? [])].some((k) => m.measures[k]?.entity === e) || [q.dimension, q.by, ...(q.columns ?? [])].some((k) => m.dims[k]?.entity === e); });
export const dimLabel = (m: Model, k: string) => (k === TIME ? "over time" : m.dims[k]?.label ?? words(k));
export const lc = (s: string) => (/^[A-Z][A-Z]/.test(s) ? s : s[0].toLowerCase() + s.slice(1));

/** Codes such as ADMINISTRATION_SUCCESS in words; W12 and CDD-0412 stay as they are. */
export function valueLabel(v: string) {
  if (v === "(none)" || v === "" || v == null) return "Not recorded";
  if (v === "(other)") return "Everything else";
  return /^[A-Z]{3,}(_[A-Z]+)+$|^[A-Z]{5,}$/.test(v) ? words(v.toLowerCase()) : v;
}

export type Why = { head: string; text: string; raw: string; measures: string[]; dims: string[] };
/** A real link the catalogue knows but the pack does not use: every step from the measure's thing is "each has one". */
const realPath = (m: Model, a: string, b: string) => { const q = [a], seen = new Set(q); while (q.length) { const k = q.shift()!; if (k === b) return a !== b; for (const l of m.links) if (l.from === k && l.type === "many_to_one" && !seen.has(l.to)) { seen.add(l.to); q.push(l.to); } } return false; };
/** Turns a refusal from the data service into plain words (docs/ux/JOURNEY.md), with what would work instead. */
export function why(m: Model, x: Explain, mk?: string, dk?: string): Why {
  const raw = x.error ?? "", me = mk ? m.measures[mk] : undefined, de = dk ? m.dims[dk] : undefined;
  const A = me && m.byKey[me.entity], B = de && m.byKey[de.entity];
  const list = (re: RegExp) => (raw.match(re)?.[1] ?? "").split(",").map((s) => s.trim());
  const measures = [...new Set([...(x.nearest ? [x.nearest] : []), ...list(/instead: ([^.]+)/)])].filter((k) => m.measures[k]?.now);
  const dims = list(/dimension on "[^"]+": ([^.]+)/).filter((k) => m.dims[k] && m.dims[k].type !== "time");
  const out = (head: string, text = "") => ({ head, text, raw, measures, dims });
  if ((x.code === "FANOUT_REFUSED" || x.code === "NO_JOIN_PATH") && A && B && (me!.apart.includes(dk!) || realPath(m, A.key, B.key))) return out("Not connected yet.", `${A.label} and ${lc(B.label)} are linked in real life, but this link is not set up here.`);
  if (x.code === "FANOUT_REFUSED" && A && B && me && de) return out(`This would count some ${lc(A.label)} more than once.`, `One record in ${A.label} can go with several in ${B.label}, where “${de.label}” is kept.`);
  if ((x.code === "NO_JOIN_PATH" || x.code === "NEEDS_JOIN") && A && B) return out("These two cannot be combined.", `${A.label} and ${lc(B.label)} are recorded separately, with nothing that links them.`);
  if (x.code === "NO_TIME") return out(`${A?.label ?? "These"} have no dates, so we cannot show a trend.`);
  if (x.code === "TIME_DIMENSION") return out("This is a date.", "Choose “over time” instead.");
  if (x.code === "NOT_PERMITTED" || x.code === "ACCESS_HIDDEN") return out("This detail is not open to your role.");
  if (x.code === "OUT_OF_SCOPE") return out("This is outside your area.");
  if (x.code === "TOO_HEAVY") return out("That is too much to show at once.", "Pick a shorter time or weeks instead of days.");
  return out("This can’t be shown.", raw.replace(/"([a-z_]+)"/g, (_, k) => `“${m.byKey[k]?.label ?? m.dims[k]?.label ?? m.measures[k]?.label ?? k}”`));
}

/** Partners never see internal quality measures or details, so for them these are not in the model at all. */
export function forRoleModel(m: Model, role: string): Model {
  if (role !== "partner") return m;
  const measures = Object.fromEntries(Object.entries(m.measures).filter(([, x]) => x.safe)), dims = Object.fromEntries(Object.entries(m.dims).filter(([, d]) => d.safe));
  const ok = (q: any) => [q?.measure, ...(q?.measures ?? [])].every((k) => !k || measures[k]) && [q?.dimension, q?.by, ...(q?.columns ?? []), ...(q?.filters ?? []).map((f: any) => f.dimension)].every((k) => !k || dims[k]);
  // A thing whose every number is internal is left off the map altogether.
  const all = Object.values(m.measures), entities = m.entities.filter((e) => { const own = all.filter((x) => x.entity === e.key); return !own.length || own.some((x) => x.safe); }).map((e) => ({ ...e, fields: e.fields.filter((f) => f.safe) }));
  const byKey = Object.fromEntries(entities.map((e) => [e.key, e])), links = m.links.filter((l) => byKey[l.from] && byKey[l.to]), groups = m.groups.filter((g) => entities.some((e) => e.group === g));
  return { ...m, measures, dims, entities, byKey, links, groups, reports: m.reports.map((r) => ({ ...r, sections: r.sections.filter((s) => s.partnerSafe !== false && ok(s.query)) })).filter((r) => r.for.includes("partner")), questions: m.questions.filter((q) => m.reports.some((r) => r.key === q.report && r.for.includes("partner"))) };
}

/** Leaves out measures and reports made only for another type of campaign. */
export function forCampaignType(m: Model, type?: string): Model {
  const all = Object.values(m.measures).flatMap((x) => x.types ?? []); if (!type || !all.includes(type)) return m;
  const fits = (t?: string[]) => !t?.length || t.includes(type), measures = Object.fromEntries(Object.entries(m.measures).filter(([, x]) => fits(x.types)));
  const reports = m.reports.filter((r) => fits(r.campaignTypes)).map((r) => ({ ...r, sections: r.sections.filter((s) => fits(s.campaignTypes)).filter((s) => !(s.query as Query)?.measure || measures[(s.query as Query).measure!]).map((s) => { const q = s.query as Query; return q?.measures ? { ...s, query: { ...q, measures: q.measures.filter((k) => measures[k]) } } : s; }) }));
  return { ...m, measures, reports, questions: m.questions.filter((q) => reports.some((r) => r.key === q.report)) };
}
