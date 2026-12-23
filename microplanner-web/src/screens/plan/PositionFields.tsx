// Where something is: click it on the map, or type latitude and longitude. Read them with parsePosition
// (lib/parse.ts). The map is there when the page gives its places with <PlacesOnMap>.

import { createContext, useContext, useState } from "react";
import type { Location, Outline } from "../../api/types";
import { parsePosition } from "../../lib/parse";
import type { Spot } from "../../lib/questions";
import { PlanMap } from "./PlanMap";

export interface PositionText {
  lat: string;
  lon: string;
}

/** What to draw around a pin. */
export const PlacesOnMap = createContext<{ places: Location[]; outlines: Outline[] } | null>(null);

export function PositionFields({
  value,
  onChange,
  optional = false,
  mapOpen = false,
  near = null,
  nearLabel,
}: {
  value: PositionText;
  onChange: (next: PositionText) => void;
  optional?: boolean;
  /** Start with the map: the form is about the position. */
  mapOpen?: boolean;
  /** Start here, with a ring around it, instead of with the whole plan. */
  near?: Spot | null;
  nearLabel?: string;
}) {
  const world = useContext(PlacesOnMap);
  const [open, setOpen] = useState(mapOpen);
  const suffix = optional ? " (optional)" : "";
  const where = parsePosition(value.lat, value.lon);
  return (
    <>
      {world && (
        <div>
          <button type="button" className="s small" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide the map" : `Choose the place on the map${suffix}`}
          </button>
        </div>
      )}
      {world && open && (
        <div className="pin-map">
          <p className="small flush">
            <strong>Click the map where it is.</strong> You can click again, or pull the pin.
          </p>
          <PlanMap
            places={world.places}
            outlines={world.outlines}
            points={null}
            height={320}
            spot={near}
            spotLabel={nearLabel}
            pin={where === "invalid" ? null : where}
            onPin={(p) => onChange({ ...value, lat: String(p.latitude), lon: String(p.longitude) })}
          />
        </div>
      )}
      <div className="row tight">
        <label className="grow small">
          Latitude{suffix}
          <input
            className="i"
            inputMode="decimal"
            placeholder="10.1"
            value={value.lat}
            onChange={(e) => onChange({ ...value, lat: e.target.value })}
          />
        </label>
        <label className="grow small">
          Longitude{suffix}
          <input
            className="i"
            inputMode="decimal"
            placeholder="15.2"
            value={value.lon}
            onChange={(e) => onChange({ ...value, lon: e.target.value })}
          />
        </label>
      </div>
      {where === "invalid" && (
        <span className="down small">
          Give both latitude (−90 to 90) and longitude (−180 to 180){optional ? ", or neither" : ""}.
        </span>
      )}
    </>
  );
}
