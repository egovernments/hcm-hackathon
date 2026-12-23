// The rates every calculation uses (people per household, nets per bale…): see them, change one for the plan
// or one health area, or go back to the template's value.

import { useState } from "react";
import { api } from "../../api/client";
import type { Location, Rate } from "../../api/types";
import { Chip, ErrorNote, useAction } from "../../components/ui";
import { useCurrency } from "../../components/Currency";
import { formatNumber, rateLabel, unitLabel } from "../../labels";
import { parseNumber } from "../../lib/parse";

interface Editing {
  key: string;
  value: string;
  area: string; // "" = the whole plan
}

const SOURCE_WORD: Record<string, string> = {
  template: "From the template",
  master_data: "From the standard figures",
  user: "Your value",
};

export function RatesPanel({
  planId,
  rates,
  areas,
  editable,
  onChanged,
}: {
  planId: string;
  rates: Rate[];
  areas: Location[];
  editable: boolean;
  onChanged: (what: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Editing | null>(null);
  const action = useAction();
  const currency = useCurrency();
  const ordered = [...rates.filter((r) => !r.location_id), ...rates.filter((r) => r.location_id)];

  const save = async (key: string, value: number | null, area: string | null) => {
    const ok = await action.run(() => api.setRate(planId, key, value, area));
    if (!ok) return;
    setEdit(null);
    const where = area ? ` in ${areas.find((a) => a.id === area)?.name}` : "";
    await onChanged(
      value === null
        ? `${rateLabel(key)}${where} back to the template's value`
        : `${rateLabel(key)} = ${value}${where}`,
    );
  };

  return (
    <div className="c pad">
      <div className="row">
        <h3 className="grow flush">Rates</h3>
        <button className="q" onClick={() => setOpen(!open)}>
          {open ? "Hide" : "See and change"}
        </button>
      </div>
      <p className="muted small sub">The numbers every calculation uses. Change one and the plan is recalculated.</p>
      {open && (
        <div className="rise">
          <ErrorNote error={action.error} />
          {ordered.map((r) => {
            const id = `${r.key}:${r.location_id ?? ""}`;
            const editing = edit && `${edit.key}:${edit.area}` === id ? edit : null;
            const newValue = editing ? parseNumber(editing.value) : null;
            return (
              <div key={id} className="divided">
                <div className="row tight">
                  <span className="grow">
                    {rateLabel(r.key)}
                    {r.location_name && <span className="muted"> · {r.location_name} only</span>}
                  </span>
                  <strong>{formatNumber(r.value)}</strong>
                  <span className="muted small">{unitLabel(r.unit, currency)}</span>
                </div>
                <div className="row tight small">
                  <Chip tone={r.source === "user" ? "blue" : "grey"}>{SOURCE_WORD[r.source] ?? r.source}</Chip>
                  {r.value !== r.default_value && (
                    <span className="muted">usually {formatNumber(r.default_value)}</span>
                  )}
                  {editable && !editing && (
                    <button
                      className="q"
                      onClick={() => setEdit({ key: r.key, value: String(r.value), area: r.location_id ?? "" })}
                    >
                      Change
                    </button>
                  )}
                  {editable && r.source === "user" && (
                    <button className="q" disabled={action.busy} onClick={() => void save(r.key, null, r.location_id)}>
                      Undo
                    </button>
                  )}
                </div>
                {r.note && <div className="muted small">{r.note}</div>}
                {editing && (
                  <div className="row tight rise gap-above">
                    <input
                      className="i narrow"
                      inputMode="decimal"
                      value={editing.value}
                      aria-label="New value"
                      onChange={(e) => setEdit({ ...editing, value: e.target.value })}
                    />
                    <select
                      className="i auto"
                      value={editing.area}
                      aria-label="Where"
                      onChange={(e) => setEdit({ ...editing, area: e.target.value })}
                    >
                      <option value="">Whole plan</option>
                      {areas.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} only
                        </option>
                      ))}
                    </select>
                    <button
                      className="b"
                      disabled={action.busy || newValue === null}
                      onClick={() => newValue !== null && void save(r.key, newValue, editing.area || null)}
                    >
                      Save
                    </button>
                    <button className="q" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
