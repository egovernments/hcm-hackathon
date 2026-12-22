/* One control for dates: the report's, and a part's own. A range always has a first and a last day, and both count. */
import { useMemo, type ReactNode } from "react";
import "../../shared/pickers.js";
import { campOf, choicesOf, daysOf, PARTNER_DATES, periodsOf, saying, span, words } from "./dates";
import { Slot } from "./Popover";
import { usePack } from "./lib";
import type { Dates, Spec } from "./types";

const Range = "date-range" as any; // its types are written for React's own list of tags, which this app does not load
type Of = Pick<Spec, "campaign" | "filters">;
export function DatesSlot({ of, value, onPick, label, aria = "Dates" }: { of: Of; value?: Dates; onPick: (d: Dates | undefined) => void; label: string; aria?: string }) {
  return <Slot label={label} aria={aria} wide>{(close) => <DatesPick {...{ of, value, onPick, close }} />}</Slot>;
}
function DatesPick({ of, value, onPick, close }: { of: Of; value?: Dates; onPick: (d: Dates | undefined) => void; close: () => void }) {
  const pack = usePack(), camp = campOf(of), [days, choices] = useMemo(() => { const ps = periodsOf(pack, camp); return [daysOf(ps), choicesOf(ps)]; }, [pack, camp]), end = days.at(-1)?.date;
  const now = value && span(pack, value), n = now ? (Date.parse(now.to) - Date.parse(now.from)) / 864e5 + 1 : 0, moving = !!value && "last" in value;
  return <div className="dates-pick">
    <Range label="Which days?" days={days} choices={choices} words={{ all: "The whole campaign" }} value={now ?? null} onrangechange={(e: any) => { const d = e.detail; onPick(d.all ? undefined : { from: d.from, to: d.to }); }} />
    {now && now.to === end && n <= 31 && <label className="tick"><input type="checkbox" checked={moving} onChange={(e) => onPick(e.target.checked ? { last: n } : now)} /> Always the last {n === 1 ? "day" : `${n} days`}, whenever it is opened or sent</label>}
    <button className="btn small" onClick={close}>Done</button>
  </div>;
}
/** Above the page: which days the whole report is about. */
export function DatesBar({ spec, onPick, children }: { spec: Spec; onPick: (d: Dates | undefined) => void; children?: ReactNode }) {
  const pack = usePack(); if (!periodsOf(pack, campOf(spec)).length) return <div className="daybar">{children}</div>; const s = saying(pack, spec);
  if (spec.audience === "partner") return <div className="daybar"><span className="hint">{PARTNER_DATES}</span>{children}</div>;
  return <div className="daybar" role="group" aria-label="The dates this report is about"><b>Dates</b><DatesSlot of={spec} value={spec.range} onPick={onPick} label={s.main} /><small>{s.hint}</small><span className="hint">Records that came in later are included.</span>{children}</div>;
}
export { words };
