// Outside data (L6): last campaign's households, the outlines and WorldPop, next to the plan's numbers. Differences
// become issues in the list above. Households and outlines come from HCM's own tables when the plan is built; a
// file of one's own can still be uploaded instead.

import { useState } from "react";
import { api, ApiError } from "../../api/client";
import type { Comparison, Dataset, WithoutPastData } from "../../api/types";
import { Chip, ErrorNote, useAction, useLoad } from "../../components/ui";
import { fieldLabel, formatNumber, plural, when } from "../../labels";
import { formatPercent } from "../../lib/format";

const SOURCE_LABEL: Record<string, string> = {
  hcm_golden_set: "Last campaign's households",
  worldpop: "WorldPop",
  boundary_shapes: "Outlines",
  google_open_buildings: "Buildings",
};

const SKIPPED_LABEL: Record<string, string> = {
  not_in_the_area_of_the_plan: "outside this plan's area",
  without_a_code_or_number_of_people: "without a boundary code or a number of people",
  of_an_earlier_campaign: "from an earlier campaign",
};

/** Loaded by the build from HCM's own tables, not uploaded by a person. */
function fromHcm(d: Dataset): boolean {
  return d.loaded_by === "engine" && (d.source === "hcm_golden_set" || d.source === "boundary_shapes");
}

/** A route this API does not have yet (an older server): nothing to show, not an error. */
function unlessMissing<T>(load: Promise<T>): Promise<T | null> {
  return load.catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  });
}

/** Above the API's limit (MP_SOURCE_GAP_PERCENT, as /dashboard reports it), so an issue was raised about it. */
function isFar(r: Comparison, gapLimit: number): boolean {
  return r.gap_percent !== null && Math.abs(r.gap_percent) > gapLimit;
}

export function sourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? source;
}

export function OutsideData({
  planId,
  editable,
  version,
  gapLimit,
  onChanged,
}: {
  planId: string;
  editable: boolean;
  version: number;
  gapLimit: number;
  onChanged: (what: string) => Promise<void>;
}) {
  const data = useLoad(
    () => Promise.all([api.datasets(planId), api.allComparison(planId), unlessMissing(api.withoutPastData(planId))]),
    [planId],
    version,
  );
  const [open, setOpen] = useState(false);
  const [ownFile, setOwnFile] = useState(false);
  const [adding, setAdding] = useState<"households" | "outlines" | null>(null);
  const action = useAction();

  const datasets: Dataset[] = data.data?.[0] ?? [];
  const rows: Comparison[] = data.data?.[1] ?? [];
  const noPastData: WithoutPastData[] | null = data.data?.[2] ?? null;
  const golden = datasets.find((d) => d.source === "hcm_golden_set");
  const shapes = datasets.find((d) => d.source === "boundary_shapes");
  const missing = rows.filter((r) => !r.location_id);
  // Open when a file of one's own is in use, so it can be taken out.
  const showOwn = ownFile || [golden, shapes].some((d) => d !== undefined && !fromHcm(d));
  const far = rows.filter((r) => r.location_id && isFar(r, gapLimit));

  const changed = async (what: string) => {
    await data.reload();
    await onChanged(what);
  };

  const remove = async (what: "households" | "outlines") => {
    const ok = await action.run(() => (what === "households" ? api.removeGoldenSet(planId) : api.removeShapes(planId)));
    if (ok !== undefined)
      await changed(what === "households" ? "Took out last campaign's households" : "Took out the outlines");
  };

  return (
    <div className="c pad">
      <div className="row">
        <h3 className="grow flush">Compare with outside data</h3>
        {rows.length > 0 && (
          <button className="q" onClick={() => setOpen(!open)}>
            {open ? "Hide" : "See the comparison"}
          </button>
        )}
      </div>
      <p className="muted small sub">
        Last campaign's registered households, the outlines of villages, and WorldPop if the server has it. Big
        differences show up as things to look at.
      </p>
      <ErrorNote error={data.error ?? action.error} />

      {datasets.filter((d) => d.source !== "google_open_buildings").length === 0 && !adding && (
        <p className="small" style={{ margin: "0 0 8px" }}>
          Last campaign's households and the outlines come from HCM when you build the plan.
        </p>
      )}
      {datasets
        .filter((d) => d.source !== "google_open_buildings")
        .map((d) => (
          <div key={d.id} className="divided">
            <div className="row tight">
              <Chip tone="blue">{sourceLabel(d.source)}</Chip>
              <strong className="grow">{d.label}</strong>
              {fromHcm(d) && <Chip tone="green">From HCM, loaded automatically</Chip>}
              <span className="muted small">{d.data_year}</span>
            </div>
            <div className="muted small">
              {d.source === "worldpop"
                ? plural(d.record_count, "grid square")
                : d.source === "boundary_shapes"
                  ? plural(d.record_count, "outline")
                  : plural(d.record_count, "household")}{" "}
              used
              {Object.entries(d.skipped).filter(([, n]) => n > 0).length > 0 &&
                ` · left out: ${Object.entries(d.skipped)
                  .filter(([, n]) => n > 0)
                  .map(([why, n]) => `${n} ${SKIPPED_LABEL[why] ?? why.replace(/_/g, " ")}`)
                  .join(", ")}`}
              {" · "}
              {when(d.loaded_at)}
              {d.licence && <> · {d.licence}</>}
            </div>
          </div>
        ))}

      {rows.length > 0 && (
        <p className="small" style={{ margin: "8px 0" }}>
          {missing.length > 0 && (
            <strong className="down">{plural(missing.length, "place")} the plan does not have. </strong>
          )}
          {far.length > 0
            ? `${plural(far.length, "number")} differ by more than ${gapLimit}%.`
            : missing.length === 0
              ? "The plan agrees with the outside data."
              : ""}
        </p>
      )}

      {noPastData && noPastData.length > 0 && <NoPastData villages={noPastData} />}

      {editable && !adding && !showOwn && (
        <button className="q small gap-above" onClick={() => setOwnFile(true)}>
          Use my own file instead
        </button>
      )}
      {editable && !adding && showOwn && (
        <div className="stack" style={{ gap: 6, marginTop: 6 }}>
          <p className="muted small flush">A file you upload counts instead of HCM's data, until you take it out.</p>
          <div className="row">
            <button className="s" onClick={() => setAdding("households")}>
              {golden ? "Load the households again" : "Load last campaign's households"}
            </button>
            {golden && !fromHcm(golden) && (
              <button className="q" disabled={action.busy} onClick={() => void remove("households")}>
                Take them out
              </button>
            )}
          </div>
          <div className="row">
            <button className="s" onClick={() => setAdding("outlines")}>
              {shapes ? "Load the outlines again" : "Load village outlines"}
            </button>
            {shapes && !fromHcm(shapes) && (
              <button className="q" disabled={action.busy} onClick={() => void remove("outlines")}>
                Take them out
              </button>
            )}
          </div>
        </div>
      )}
      {adding && (
        <DatasetForm
          planId={planId}
          kind={adding}
          onCancel={() => setAdding(null)}
          onLoaded={async (d) => {
            setAdding(null);
            await changed(
              `Loaded ${d.label}: ${plural(d.record_count, adding === "outlines" ? "outline" : "household")}`,
            );
          }}
        />
      )}

      {open && <ComparisonTable rows={rows} gapLimit={gapLimit} />}
    </div>
  );
}

/** Villages no outside source has a number for. They are not "no difference": nobody knows. */
function NoPastData({ villages }: { villages: WithoutPastData[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="note gap-above">
      <div className="row tight">
        <strong className="grow">
          {plural(villages.length, "village")} {villages.length === 1 ? "has" : "have"} no past data
        </strong>
        <button className="q small" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "Show them"}
        </button>
      </div>
      <div className="small">Nothing to compare them with: check their numbers another way.</div>
      {open && (
        <table className="t small gap-above">
          <thead>
            <tr>
              <th>Village</th>
              <th>Health area</th>
              <th className="r">People in the plan</th>
            </tr>
          </thead>
          <tbody>
            {villages.map((v) => (
              <tr key={v.location_id}>
                <td>
                  {v.name}
                  {v.boundary_code && <span className="muted"> ({v.boundary_code})</span>}
                </td>
                <td>{v.health_area}</td>
                <td className="r">{v.population === null ? "—" : formatNumber(v.population)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DatasetForm({
  planId,
  kind,
  onCancel,
  onLoaded,
}: {
  planId: string;
  kind: "households" | "outlines";
  onCancel: () => void;
  onLoaded: (d: Dataset) => Promise<void>;
}) {
  const lastYear = new Date().getFullYear() - 1;
  const outlines = kind === "outlines";
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState(outlines ? "Village outlines" : `Campaign ${lastYear}`);
  const [year, setYear] = useState(String(lastYear));
  const action = useAction();
  const ready = file && label.trim() && /^\d{4}$/.test(year);

  return (
    <div className="stack rise" style={{ gap: 8, marginTop: 8 }}>
      {outlines ? (
        <p className="small flush">
          GeoJSON in latitude and longitude, each outline with its HCM code as the property <code>boundary_code</code>.
          Outlines of neighbouring places help too: their buildings are then not taken for a gap of this plan.
        </p>
      ) : (
        <p className="small flush">
          A CSV with the columns <code>boundary_code</code>, <code>latitude</code>, <code>longitude</code> and{" "}
          <code>people</code>, one row per household. Other columns are not read, positions are rounded to about 100 m,
          and the file is not kept.
        </p>
      )}
      <input
        className="i"
        type="file"
        accept={outlines ? ".geojson,.json,application/geo+json,application/json" : ".csv,text/csv"}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <div className="row tight">
        <label className="grow small">
          Name
          <input className="i" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} />
        </label>
        <label className="small" style={{ width: 110 }}>
          Year
          <input className="i" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
        </label>
      </div>
      <ErrorNote error={action.error} />
      <div className="row">
        <button
          className="b"
          disabled={!ready || action.busy}
          onClick={async () => {
            if (!file) return;
            const d = await action.run(() =>
              outlines
                ? api.loadShapes(planId, file, label.trim(), Number(year))
                : api.loadGoldenSet(planId, file, label.trim(), Number(year)),
            );
            if (d) await onLoaded(d);
          }}
        >
          {action.busy ? "Loading…" : "Load and compare"}
        </button>
        <button className="q" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ComparisonTable({ rows, gapLimit }: { rows: Comparison[]; gapLimit: number }) {
  return (
    <div className="scroll rise gap-above">
      <table className="t small">
        <thead>
          <tr>
            <th>Place</th>
            <th>Source</th>
            <th className="r">Their number</th>
            <th className="r">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.source}:${r.boundary_code}:${r.field}:${i}`}>
              <td>
                {r.location_name ?? r.boundary_name}
                {!r.location_id && (
                  <>
                    {" "}
                    <Chip tone="amber">Not in the plan</Chip>
                  </>
                )}
              </td>
              <td className="muted">
                {sourceLabel(r.source)} {r.data_year}
              </td>
              <td className="r">
                {formatNumber(r.value)} <span className="muted">{fieldLabel(r.field).toLowerCase()}</span>
              </td>
              <td className={`r ${isFar(r, gapLimit) ? "down" : ""}`}>
                {r.gap_percent === null ? "—" : formatPercent(r.gap_percent)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
