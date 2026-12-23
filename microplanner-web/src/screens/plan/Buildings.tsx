// Buildings (L7): check the plan against Google Open Buildings. Every building gets one owner and one colour;
// what that means shows up as things to look at (missed settlements, sites too far, extra camps).

import { useState } from "react";
import { api } from "../../api/client";
import type { Buildings as BuildingsData, Camps, Location, MapPoints, Outline } from "../../api/types";
import { Chip, ErrorNote, useAction, useLoad } from "../../components/ui";
import { formatNumber, plural } from "../../labels";
import { PlanMap, STATUS_COLOUR, STATUS_WORDS, Swatch } from "./PlanMap";

const ORDER = ["covered", "too_far", "site_unknown", "not_in_plan", "gap", "outside_plan"];

/** The switch, the colours, and what each extra camp would bring. In the side column. */
export function BuildingsPanel({
  planId,
  editable,
  version,
  onChanged,
}: {
  planId: string;
  editable: boolean;
  version: number;
  onChanged: (what: string) => Promise<void>;
}) {
  const data = useLoad(() => api.buildings(planId), [planId], version);
  const action = useAction();
  const b: BuildingsData | null = data.data;
  const total = b ? Object.values(b.counts).reduce((s, n) => s + n, 0) : 0;

  const toggle = async () => {
    const next = await action.run(() => (b?.is_on ? api.buildingsOff(planId) : api.buildingsOn(planId)));
    if (next) {
      data.setData(next);
      await onChanged(next.is_on ? "Checked the plan against buildings" : "Stopped checking against buildings");
    }
  };

  return (
    <div className="c pad">
      <div className="row">
        <h3 className="grow flush">Buildings</h3>
        {b?.is_on && <Chip tone="green">On</Chip>}
      </div>
      <p className="muted small sub">
        Google Open Buildings: rooftops seen from space. Finds settlements the files missed and villages too far from
        their site.
      </p>
      <ErrorNote error={data.error ?? action.error} />
      {b?.is_on && b.dataset && (
        <p className="small" style={{ margin: "0 0 8px" }}>
          {b.dataset.label} ({b.dataset.data_year}): {plural(total, "building")} in the area.
        </p>
      )}
      {b?.is_on && total > 0 && (
        <ul style={{ listStyle: "none", margin: "0 0 8px", padding: 0 }} className="small">
          {ORDER.filter((s) => b.counts[s]).map((s) => (
            <li key={s} className="row" style={{ gap: 6, padding: "2px 0" }}>
              <Swatch colour={STATUS_COLOUR[s] ?? "#999"} />
              <span className="grow">{STATUS_WORDS[s] ?? s}</span>
              <strong>{formatNumber(b.counts[s])}</strong>
            </li>
          ))}
        </ul>
      )}
      {b?.is_on && b.villages_without_buildings.length > 0 && (
        <p className="small" style={{ margin: "0 0 8px" }}>
          <strong className="down">No buildings found near:</strong> {b.villages_without_buildings.join(", ")}. Check
          the village's place.
        </p>
      )}
      {editable && b && (
        <button className={b.is_on ? "q" : "s"} disabled={action.busy} onClick={() => void toggle()}>
          {action.busy ? "Reading the buildings…" : b.is_on ? "Stop checking" : "Check against buildings"}
        </button>
      )}
      {b?.is_on && <CampSteps planId={planId} version={version} />}
    </div>
  );
}

function CampSteps({ planId, version }: { planId: string; version: number }) {
  const [open, setOpen] = useState(false);
  const camps = useLoad<Camps | null>(
    () => (open ? api.camps(planId) : Promise.resolve(null)),
    [planId, open],
    version,
  );
  return (
    <div style={{ marginTop: 10, borderTop: "1px solid var(--line-soft)", paddingTop: 10 }}>
      <button className="q" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "What would extra camps bring?"}
      </button>
      <ErrorNote error={camps.error} />
      {open && camps.data && (
        <div className="small rise" style={{ marginTop: 6 }}>
          <p style={{ margin: "0 0 6px" }}>
            Today {formatNumber(camps.data.people_in_reach)} of {formatNumber(camps.data.people)} people live within
            reach of their site.
          </p>
          <table className="t">
            <thead>
              <tr>
                <th>Extra camps</th>
                <th className="r">In reach</th>
                <th>Where</th>
              </tr>
            </thead>
            <tbody>
              {camps.data.steps.map((s) => (
                <tr key={s.extra_camps}>
                  <td>{s.extra_camps === 0 ? "None" : `+${s.extra_camps}`}</td>
                  <td className="r">
                    {formatNumber(s.people_in_reach)} <span className="muted">({Math.round(s.share * 100)}%)</span>
                  </td>
                  <td>{s.camps.map((c) => `${c.place} (+${formatNumber(c.people_gained)})`).join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            The camps worth it are also in the list above, where they can be accepted.
          </p>
        </div>
      )}
    </div>
  );
}

/** The map card in the main column. Reloads when `version` changes. */
export function MapCard({ planId, places, version }: { planId: string; places: Location[]; version: number }) {
  const [open, setOpen] = useState(true);
  const data = useLoad<[Outline[], MapPoints | null]>(
    async () => {
      const [outlines, b] = await Promise.all([api.outlines(planId), api.buildings(planId)]);
      const points = b.is_on ? await api.buildingPoints(planId) : null;
      return [outlines, points];
    },
    [planId],
    version,
  );
  const anything =
    (data.data?.[0].length ?? 0) > 0 ||
    (data.data?.[1]?.points.length ?? 0) > 0 ||
    places.some((p) => p.latitude !== null);
  return (
    <div className="c pad">
      <div className="row">
        <h2 className="grow flush">Map</h2>
        {anything && (
          <button className="q" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "Show"}
          </button>
        )}
      </div>
      <ErrorNote error={data.error} />
      {open && data.data && (
        <div className="gap-above">
          <PlanMap places={places} outlines={data.data[0]} points={data.data[1]} />
        </div>
      )}
    </div>
  );
}
