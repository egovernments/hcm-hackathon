// "Something else": the same fix with the values of the user. Only the fields this kind of fix has.

import { useState } from "react";
import type { EditFix, Location } from "../../api/types";
import { PositionFields } from "../plan/PositionFields";
import { ReasonForm } from "../../components/ReasonForm";
import { buildEdit, fixForm, fixKind, type Fix, type FixForm } from "../../lib/issues";
import type { Spot } from "../../lib/questions";
import { codeLabel, rateLabel } from "../../labels";

export function EditFixForm({
  fix,
  sites,
  villages,
  vehicles,
  busy,
  near = null,
  nearLabel,
  onCancel,
  onSave,
}: {
  fix: Fix;
  sites: Location[];
  villages: Location[];
  vehicles: string[];
  busy: boolean;
  /** Where the question is about, to start the map there. */
  near?: Spot | null;
  nearLabel?: string;
  onCancel: () => void;
  onSave: (edit: EditFix, note: string) => Promise<void>;
}) {
  const [form, setForm] = useState<FixForm>(() => fixForm(fix));
  const set = (key: keyof FixForm) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const kind = fixKind(fix);
  const edit = buildEdit(fix, form);
  const areaId = fix.healthAreaId ?? villages.find((v) => v.id === fix.locationId)?.parent_id;
  const areaSites = sites.filter((s) => !areaId || s.parent_id === areaId);
  const showPosition = fix.position !== undefined || kind === "position" || kind === "site";

  const siteSelect = (
    <label className="small">
      Served by
      <select className="i" value={form.site} onChange={set("site")}>
        {areaSites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <ReasonForm
      optional
      placeholder="Why? (optional)"
      submitLabel="Use my values"
      disabled={!edit}
      busy={busy}
      onSubmit={async (why) => {
        if (edit) await onSave(edit, why);
      }}
      onCancel={onCancel}
    >
      {kind === "site" && (
        <label className="small">
          Name
          <input className="i" value={form.name} onChange={set("name")} />
        </label>
      )}
      {kind === "position" && <p className="small flush">Put it somewhere else:</p>}
      {kind === "move" && siteSelect}
      {kind === "village" && (
        <>
          <label className="small">
            Name
            <input className="i" value={form.name} onChange={set("name")} />
          </label>
          <label className="small">
            People
            <input className="i" inputMode="numeric" value={form.people} onChange={set("people")} />
          </label>
          {siteSelect}
        </>
      )}
      {kind === "vehicle" && (
        <label className="small">
          Vehicle
          <select className="i" value={form.value} onChange={set("value")}>
            {vehicles.map((v) => (
              <option key={v} value={v}>
                {codeLabel(v)}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === "number" && (
        <label className="small">
          {fix.command === "set_assumption" ? rateLabel(fix.key ?? "") : "Your value"}
          <input className="i" inputMode="decimal" value={form.value} onChange={set("value")} />
        </label>
      )}
      {showPosition && (
        <PositionFields
          mapOpen
          near={near}
          nearLabel={nearLabel}
          value={form}
          onChange={({ lat, lon }) => setForm({ ...form, lat, lon })}
        />
      )}
    </ReasonForm>
  );
}
