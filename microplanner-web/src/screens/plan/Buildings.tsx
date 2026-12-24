// Buildings (L7): check the plan against Google Open Buildings. Every building gets one owner and one colour;
// what that means shows up as things to look at (missed settlements, sites too far, extra camps).

import { useState } from "react";
import { api } from "../../api/client";
import type { Buildings as BuildingsData, Camps, Dataset, Location, MapPoints, Outline } from "../../api/types";
import { Chip, ErrorNote, useAction, useLoad } from "../../components/ui";
import { formatNumber, plural } from "../../labels";
import { PlanMap, STATUS_COLOUR, STATUS_WORDS, Swatch } from "./PlanMap";

const ORDER = ["covered", "too_far", "site_unknown", "not_in_plan", "gap", "outside_plan", "owner_unknown"];

/** "Google Open Buildings, CC BY 4.0": the credit the licence asks for wherever the data is shown. */
export function datasetCredit(dataset: Pick<Dataset, "label" | "licence">): string {
  return dataset.licence ? `${dataset.label}, ${dataset.licence}` : dataset.label;
}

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
        {b?.dataset ? datasetCredit(b.dataset) : "Buildings seen from space"}: rooftops seen from space. Finds
        settlements your data misses and villages too far from their site.
      </p>
      <ErrorNote error={data.error ?? action.error} />
      {b?.is_on && b.dataset && (
        <p className="small" style={{ margin: "0 0 8px" }}>
          {plural(total, "building")} in the area.
          <span className="muted block">
            Source: {datasetCredit(b.dataset)} ({b.dataset.data_year})
          </span>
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

const REACH_KM = [1, 3, 5, 10];

/**
 * The map card in the main column. Reloads when `version` changes.
 * Buildings: the whole area (as many as the API sends at once), or all of them around one village.
 */
export function MapCard({
  planId,
  places,
  version,
  notes,
}: {
  planId: string;
  places: Location[];
  version: number;
  /** What was changed at each place, and why. */
  notes?: ReadonlyMap<string, string[]>;
}) {
  const [open, setOpen] = useState(true);
  const [village, setVillage] = useState("");
  const [km, setKm] = useState(3);
  const data = useLoad<{ outlines: Outline[]; points: MapPoints | null; credit: string | null; focus: string | null }>(
    async () => {
      const [outlines, b] = await Promise.all([api.outlines(planId), api.buildings(planId)]);
      const points = b.is_on ? await api.buildingPoints(planId, village ? { locationId: village, km } : null) : null;
      const credit = b.is_on && b.dataset ? datasetCredit(b.dataset) : null;
      // The key of what was loaded, not of what is chosen: the map zooms once these buildings are here.
      return { outlines, points, credit, focus: village ? `${village}:${km}` : null };
    },
    [planId, village, km],
    version,
  );
  const villages = places.filter((p) => p.level === "settlement").sort((a, b) => a.name.localeCompare(b.name));
  const areas = Array.from(new Set(villages.map((v) => v.parent_name ?? "")));
  const shown = data.data;
  const anything =
    (shown?.outlines.length ?? 0) > 0 ||
    (shown?.points?.points.length ?? 0) > 0 ||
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
      {shown && !anything && (
        <p className="muted flush gap-above">
          No village or site of this plan has a position yet, and there are no outlines of the area.
        </p>
      )}
      {open && anything && shown?.points && (
        <div className="row tight small gap-above">
          <label className="row tight">
            Buildings shown
            <select className="i auto" value={village} onChange={(e) => setVillage(e.target.value)}>
              <option value="">The whole area</option>
              {areas.map((area) => (
                <optgroup key={area} label={area || "No health area"}>
                  {villages
                    .filter((v) => (v.parent_name ?? "") === area)
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        Around {v.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          {village && (
            <label className="row tight">
              within
              <select className="i auto" value={km} onChange={(e) => setKm(Number(e.target.value))}>
                {REACH_KM.map((k) => (
                  <option key={k} value={k}>
                    {k} km
                  </option>
                ))}
              </select>
            </label>
          )}
          {data.loading && <span className="muted">Loading the buildings…</span>}
          {!village && <span className="muted">Or click a village on the map.</span>}
        </div>
      )}
      {open && shown && anything && (
        <div className="gap-above">
          <PlanMap
            places={places}
            outlines={shown.outlines}
            points={shown.points}
            buildingsCredit={shown.credit}
            focus={shown.focus}
            notes={notes}
            onPickVillage={shown.points ? setVillage : undefined}
          />
        </div>
      )}
    </div>
  );
}
