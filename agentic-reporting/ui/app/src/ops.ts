/* Every change to a report's parts, by name. Hand, keyboard and chat are meant to end here, so a change means the same whoever makes it.
   Each one takes the report and returns a new one, or the same one when there is nothing to change. None of them touches what it was given. */
import type { Section, Spec } from "./types";

/** `before`: the part it lands in front of; null is the end of the page. */
export type Op =
  | { op: "add"; part: Section; before: string | null }
  | { op: "move"; id: string; before: string | null }
  | { op: "step"; id: string; by: -1 | 1 }
  | { op: "remove"; id: string };

export const at = (s: Spec, id: string | null) => s.sections.findIndex((x) => x.id === id);
/** The part that follows this one; null when it is the last. */
export const after = (s: Spec, id: string | null): string | null => { const i = at(s, id); return i < 0 ? null : s.sections[i + 1]?.id ?? null; };

export function run(spec: Spec, o: Op): Spec {
  const l = spec.sections, put = (part: Section, before: string | null, from: Section[]) => { const i = before === null ? -1 : from.findIndex((x) => x.id === before), n = [...from]; n.splice(i < 0 ? n.length : i, 0, part); return n; };
  if (o.op === "add") return { ...spec, sections: put(o.part, o.before, l) };
  const i = at(spec, o.id); if (i < 0) return spec;
  if (o.op === "remove") return { ...spec, sections: l.filter((x) => x.id !== o.id) };
  if (o.op === "step") { const j = i + o.by; if (j < 0 || j >= l.length) return spec; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return { ...spec, sections: n }; }
  if (o.before === o.id) return spec;
  const n = put(l[i], o.before, l.filter((x) => x.id !== o.id));
  return n.every((x, k) => x === l[k]) ? spec : { ...spec, sections: n };
}
