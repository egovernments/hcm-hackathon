// Questions that need more than yes or no: the user enters the vehicle, the number or the place here, one line for
// each site or village the question is about. Every line saves on its own; the question closes when all are done.

import { useState, type ReactNode } from "react";
import { api } from "../../api/client";
import type { Issue, Location } from "../../api/types";
import { ErrorNote, useAction } from "../../components/ui";
import { placesToEnter, type PlaceToEnter } from "../../lib/byHand";
import { parseCount, parseNumber, parsePosition } from "../../lib/parse";
import { ACCESS_CODES, codeLabel, plural } from "../../labels";
import { ShowMore, useShown } from "../plan/Filters";
import { SitePlace } from "../plan/PlanEdits";
import { PositionFields } from "../plan/PositionFields";

export interface ByHandProps {
  planId: string;
  issue: Issue;
  places: Location[];
  vehicles: string[];
  /** The question as the reason in the history. */
  reason: string;
  onChanged: (what: string) => Promise<void>;
}

export function ByHand(props: ByHandProps) {
  const { issue, places } = props;
  const rows = placesToEnter(issue, places);
  const [shown, more] = useShown(6, issue.id);
  if (!rows.length) return null;
  if (
    issue.rule === "default_value_used" ||
    issue.rule === "depot_distance_zero" ||
    issue.rule === "distance_to_old_site"
  )
    return <Values {...props} rows={rows} />;
  return (
    <div className="by-hand">
      {rows.slice(0, shown).map((row) => (
        <Line key={row.key} row={row}>
          {issue.rule === "site_without_position" && row.place ? (
            <SitePlace
              planId={props.planId}
              site={row.place}
              villages={places.filter((p) => p.level === "settlement")}
              areaCode={places.find((p) => p.id === row.place?.parent_id)?.boundary_code ?? null}
              onChanged={props.onChanged}
            />
          ) : row.place ? (
            <VillagePlace {...props} village={row.place} />
          ) : (
            <NewVillage {...props} row={row} />
          )}
        </Line>
      ))}
      <ShowMore shown={shown} total={rows.length} onMore={more} noun="place" />
    </div>
  );
}

function Line({ row, children }: { row: PlaceToEnter; children: ReactNode }) {
  return (
    <div className="divided">
      <strong>{row.name}</strong> {row.hint && <span className="muted small">{row.hint}</span>}
      <div className="gap-above">{children}</div>
    </div>
  );
}

/** What to ask for each place, by the field the question is about. */
const ENTER: Record<string, { words: (name: string) => string; codes?: true }> = {
  transport_mode: { words: (name) => `Vehicle for ${name}`, codes: true },
  access: { words: (name) => `Access to ${name}`, codes: true },
  depot_distance_km: { words: (name) => `Kilometres from the depot to ${name}` },
  distance_to_site_km: { words: (name) => `Kilometres from ${name} to its site` },
};

/** One value for each place, saved together: a vehicle, an access, or a distance. */
function Values({ planId, issue, vehicles, reason, onChanged, rows }: ByHandProps & { rows: PlaceToEnter[] }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const action = useAction();
  const field = issue.field ?? (issue.rule === "default_value_used" ? "transport_mode" : "distance_to_site_km");
  const ask = ENTER[field] ?? { words: (name: string) => name };
  const choices = field === "access" ? ACCESS_CODES : vehicles;
  const isSite = issue.rule === "default_value_used" || issue.rule === "depot_distance_zero";
  const entered = rows.flatMap(({ key }) => {
    const text = values[key] ?? "";
    const value = ask.codes ? text || null : parseNumber(text);
    return value === null || (typeof value === "number" && value < 0) ? [] : [{ id: key, value }];
  });
  const set = (id: string) => (e: { target: { value: string } }) => setValues({ ...values, [id]: e.target.value });

  const save = async () => {
    const ok = await action.run(async () => {
      for (const { id, value } of entered) await api.changeNumber(planId, id, field, { value, reason });
      return true;
    });
    if (ok) await onChanged(`Saved for ${plural(entered.length, isSite ? "site" : "village")}`);
  };

  return (
    <div className="by-hand">
      {rows.map(({ key, name }) => (
        <label key={key} className="row tight divided">
          <span className="grow">{ask.words(name)}</span>
          {ask.codes ? (
            <select className="i auto" value={values[key] ?? ""} onChange={set(key)}>
              <option value="">Choose…</option>
              {choices.map((v) => (
                <option key={v} value={v}>
                  {codeLabel(v)}
                </option>
              ))}
            </select>
          ) : (
            <input className="i narrow" inputMode="decimal" value={values[key] ?? ""} onChange={set(key)} />
          )}
        </label>
      ))}
      <ErrorNote error={action.error} />
      <button className="b gap-above" disabled={action.busy || !entered.length} onClick={() => void save()}>
        {action.busy ? "Saving…" : entered.length < rows.length ? `Save ${entered.length} of ${rows.length}` : "Save"}
      </button>
    </div>
  );
}

function VillagePlace({ planId, village, reason, onChanged }: ByHandProps & { village: Location }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState({ lat: "", lon: "" });
  const action = useAction();
  const where = parsePosition(text.lat, text.lon);
  if (!open)
    return (
      <button className="s small" onClick={() => setOpen(true)}>
        Put it on the map
      </button>
    );
  const save = async () => {
    if (!where || where === "invalid") return;
    const ok = await action.run(() => api.setPosition(planId, village.id, { ...where, reason }));
    if (ok) await onChanged(`Put ${village.name} on the map`);
  };
  return (
    <div className="stack tight">
      <PositionFields mapOpen value={text} onChange={setText} />
      <ErrorNote error={action.error} />
      <div className="row tight">
        <button
          className="b"
          disabled={action.busy || where === null || where === "invalid"}
          onClick={() => void save()}
        >
          Save the place
        </button>
        <button className="q" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** A village that is not in the plan yet: how many people, and which site serves it. */
function NewVillage({ planId, row, places, reason, onChanged }: ByHandProps & { row: PlaceToEnter }) {
  const [people, setPeople] = useState("");
  const sites = places.filter((p) => p.level === "site" && (!row.areaId || p.parent_id === row.areaId));
  const [siteId, setSiteId] = useState(sites.length === 1 ? (sites[0]?.id ?? "") : "");
  const action = useAction();
  const population = parseCount(people);
  const site = sites.find((s) => s.id === siteId);

  const add = async () => {
    if (population === null || !site?.parent_id) return;
    const body = {
      name: row.name,
      health_area_id: site.parent_id,
      served_by_id: site.id,
      population,
      boundary_code: row.code ?? null,
      reason,
    };
    const ok = await action.run(() => api.addSettlement(planId, body));
    if (ok) await onChanged(`Added ${row.name} (${plural(population, "person", "people")})`);
  };

  return (
    <>
      <div className="row tight">
        <label className="small">
          People
          <input className="i narrow" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value)} />
        </label>
        <label className="small">
          Served by
          <select className="i auto" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Choose a site…</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {row.areaId ? s.name : `${s.name} (${s.parent_name ?? ""})`}
              </option>
            ))}
          </select>
        </label>
        <button className="b" disabled={action.busy || population === null || !site} onClick={() => void add()}>
          Add it to the plan
        </button>
      </div>
      <ErrorNote error={action.error} />
    </>
  );
}
