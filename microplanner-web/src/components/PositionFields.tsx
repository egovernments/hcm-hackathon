// Latitude and longitude, side by side. Read them with parsePosition (lib/parse.ts).

import { parsePosition } from "../lib/parse";

export interface PositionText {
  lat: string;
  lon: string;
}

export function PositionFields({
  value,
  onChange,
  optional = false,
}: {
  value: PositionText;
  onChange: (next: PositionText) => void;
  optional?: boolean;
}) {
  const suffix = optional ? " (optional)" : "";
  const invalid = parsePosition(value.lat, value.lon) === "invalid";
  return (
    <>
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
      {invalid && (
        <span className="down small">
          Give both latitude (−90 to 90) and longitude (−180 to 180){optional ? ", or neither" : ""}.
        </span>
      )}
    </>
  );
}
