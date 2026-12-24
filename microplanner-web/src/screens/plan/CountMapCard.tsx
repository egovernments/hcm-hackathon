// "Our count next to the last campaign", as a map: what agrees, and what is too far apart. The table below has the
// same places, so the map is for the mouse and the table for the keyboard.

import type { CountMap, Shape } from "../../lib/countMap";
import type { Verdict } from "../../lib/comparison";
import { Swatch } from "./PlanMap";

const COLOUR: Record<Verdict, string> = { ok: "#bfe0cd", check: "#efb949", missing: "#efb949", no_data: "#d7dee7" };
const MOST_NAMES = 24;

export function CountMapCard({
  map,
  limit,
  picked,
  onPick,
}: {
  map: CountMap;
  limit: number;
  picked: string | null;
  onPick: (id: string) => void;
}) {
  const has = (v: Verdict) => map.shapes.some((s) => s.verdict === v);
  // The chosen ones last: their outline is then above the neighbours'.
  const isPicked = (s: Shape) => picked !== null && s.picks === picked;
  const shapes = [...map.shapes.filter((s) => !isPicked(s)), ...map.shapes.filter(isPicked)];
  return (
    <section className="c pad count-map" aria-label="Our count next to the last campaign">
      <div className="row tight">
        <strong className="grow">Our count next to the last campaign</strong>
        {has("ok") && (
          <span className="small">
            <Swatch colour={COLOUR.ok} square /> Agrees
          </span>
        )}
        {has("check") && (
          <span className="small">
            <Swatch colour={COLOUR.check} square /> More than {limit}% apart
          </span>
        )}
        {has("no_data") && (
          <span className="small">
            <Swatch colour={COLOUR.no_data} square /> No past data
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${map.width} ${map.height}`} role="img" aria-label="Map of the plan">
        {map.frame && <path d={map.frame} className="frame" />}
        {shapes.map((s) => (
          <path
            key={s.code}
            d={s.path}
            fill={COLOUR[s.verdict]}
            className={`shape ${isPicked(s) ? "on" : ""} ${s.picks ? "can-pick" : ""}`}
            onClick={() => s.picks && onPick(s.picks)}
          >
            <title>{s.name}</title>
          </path>
        ))}
        {map.shapes.length <= MOST_NAMES &&
          map.shapes.map((s) => (
            <text key={s.code} x={s.middle[0]} y={s.middle[1]}>
              {s.name}
            </text>
          ))}
      </svg>
    </section>
  );
}
