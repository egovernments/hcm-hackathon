/* A suggestion of the assistant, put the way a person's own change would be. The assistant writes dates into every part; by hand they belong to
   the report, and the parts follow. Without this the dates at the top said something else than the parts, and the next change by hand undid them. */
import { datesIn, inDates, ownDates, setDates, span } from "./dates";
import type { Dates, Pack, Section, Spec } from "./types";

type Line = { op: string };
export function adopt(pack: Pack, was: Spec, next: Spec, changes: Line[]): Spec {
  const old = new Map(was.sections.map((s) => [s.id, s])), of = (d?: Dates) => { if (!d) return ""; const x = span(pack, d); return x ? `${x.from}|${x.to}` : JSON.stringify(d); }, time = (s?: Section) => of(s && datesIn(s.query));
  // A new part, or another one in its place, that came with days of its own keeps them, and says so.
  const keep = (s: Section, d?: Dates): Section => s.query.kind && !s.data && s.query.time && !ownDates(s) && time(s) !== of(d) ? { ...s, ownDates: true } : s;
  const fresh = (s: Section) => { const o = old.get(s.id); return !o || JSON.stringify([o.query.kind, o.query.measure, o.query.dimension]) !== JSON.stringify([s.query.kind, s.query.measure, s.query.dimension]); };
  if (!changes.some((c) => c.op === "dates")) return inDates(pack, { ...next, sections: next.sections.map((s) => fresh(s) ? keep(s, next.range) : s) });
  const here = next.sections.filter((s) => s.query.kind && !s.data && !fresh(s)), moved = here.filter((s) => time(s) !== time(old.get(s.id))), dated = moved.length ? moved : here.filter((s) => s.query.time), days = new Set(dated.map(time));
  if (days.size > 1) return next; // not one pair of dates for all: what the assistant wrote stands
  const d = dated.length ? datesIn(dated[0].query) : undefined, follow = ({ ownDates: _o, replay: _r, ...s }: Section): Section => s as Section;
  return setDates(pack, { ...next, sections: next.sections.map((s) => fresh(s) ? keep(s, d) : time(s) === of(d) ? follow(s) : s) }, d);
}
