/* Every change to a report's parts, by name. Hand, keyboard and chat are meant to end here, so a change means the same whoever makes it.
   Each one takes the report and returns a new one, or the same one when there is nothing to change. None of them touches what it was given. */
// @ts-ignore plain JavaScript, shared with the sharing service and Report setup
import { changeText } from "../../../services/share/said.mjs";
import type { Section, Spec } from "./types";

/** `before`: the part it lands in front of; null is the end of the page. */
export type Op =
  | { op: "add"; part: Section; before: string | null }
  | { op: "move"; id: string; before: string | null }
  | { op: "step"; id: string; by: -1 | 1 }
  | { op: "remove"; id: string }
  /** One part as it should be now: another figure, title, note or text. */
  | { op: "set"; part: Section }
  /** The report itself: title, dates, what it is limited to. `drop`: what it no longer has. */
  | { op: "report"; set: Partial<Omit<Spec, "sections">>; drop?: string[] };

export const at = (s: Spec, id: string | null) => s.sections.findIndex((x) => x.id === id);
/** The part that follows this one; null when it is the last. */
export const after = (s: Spec, id: string | null): string | null => { const i = at(s, id); return i < 0 ? null : s.sections[i + 1]?.id ?? null; };

export function run(spec: Spec, o: Op): Spec {
  const l = spec.sections, put = (part: Section, before: string | null, from: Section[]) => { const i = before === null ? -1 : from.findIndex((x) => x.id === before), n = [...from]; n.splice(i < 0 ? n.length : i, 0, part); return n; };
  if (o.op === "report") { const n = { ...spec, ...o.set } as Spec & Record<string, unknown>; for (const k of o.drop ?? []) delete n[k]; return n; }
  if (o.op === "set") return at(spec, o.part.id) < 0 ? spec : { ...spec, sections: l.map((x) => x.id === o.part.id ? o.part : x) };
  if (o.op === "add") return { ...spec, sections: put(o.part, o.before, l) };
  const i = at(spec, o.id); if (i < 0) return spec;
  if (o.op === "remove") return { ...spec, sections: l.filter((x) => x.id !== o.id) };
  if (o.op === "step") { const j = i + o.by; if (j < 0 || j >= l.length) return spec; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return { ...spec, sections: n }; }
  if (o.before === o.id) return spec;
  const n = put(l[i], o.before, l.filter((x) => x.id !== o.id));
  return n.every((x, k) => x === l[k]) ? spec : { ...spec, sections: n };
}

/** One text changed, by the sharing service's own rules: "title", "subtitle", "PART.title", "PART.note" or "PART.text". `why`: it can't be kept, in words to show. */
export function reword(spec: Spec, place: string, text: string): { spec: Spec; why?: undefined } | { why: string } {
  const r = changeText(spec, place, text) as { spec: Spec; why?: undefined } | { why: string }; if (!("spec" in r)) return r;
  const id = place.endsWith(".title") ? place.slice(0, -6) : null; // a title somebody typed stays when the figures change
  return { spec: id ? { ...r.spec, sections: r.spec.sections.map((s) => s.id === id ? { ...s, auto: false } as Section : s) } : r.spec };
}

const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([k, x]) => [k, canon(x)])) : v;
/** Do these two say the same, whatever the order of their fields? */
export const alike = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
/**
 * The named changes that lead from one report to another, so that a suggestion of the assistant goes the same way as a change by hand, and parts
 * it doesn't touch stay what they are. Null: they don't lead there exactly (parts without a name of their own, for example); then take `to` whole.
 */
export function between(from: Spec, to: Spec): Op[] | null {
  const ops: Op[] = [], { sections: _a, ...a } = from as Spec & Record<string, unknown>, { sections: _b, ...b } = to as Spec & Record<string, unknown>;
  const set = Object.fromEntries(Object.entries(b).filter(([k, v]) => v !== undefined && !alike(v, (a as Record<string, unknown>)[k]))), drop = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined && (b as Record<string, unknown>)[k] === undefined);
  let now = from; const go = (o: Op) => { ops.push(o); now = run(now, o); };
  if (Object.keys(set).length || drop.length) go({ op: "report", set, ...(drop.length ? { drop } : {}) });
  for (const s of from.sections) if (at(to, s.id) < 0) go({ op: "remove", id: s.id });
  for (let i = to.sections.length - 1; i >= 0; i--) {
    const part = to.sections[i], before = to.sections[i + 1]?.id ?? null, k = at(now, part.id);
    if (k < 0) { go({ op: "add", part, before }); continue; }
    if (!alike(now.sections[k], part)) go({ op: "set", part });
    if (after(now, part.id) !== before) go({ op: "move", id: part.id, before });
  }
  return alike(now, to) ? ops : null;
}
