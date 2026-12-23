// The left of "Try it out": the plan's figures by group, each with its usual and current value, and a field to try
// another one for the whole plan or for one health area.

import { useState } from "react";
import type { Location, Rate } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { GROUP_WORDS, groupRates, workersPer100 } from "../../lib/figures";
import { formatAmount } from "../../lib/money";
import { parseNumber } from "../../lib/parse";
import { canGoBack, currentValue, type Edit } from "../../lib/tryOut";
import { formatNumber, rateLabel, unitLabel } from "../../labels";

export function FigureList({
  rates,
  areas,
  edits,
  onEdit,
  onDrop,
}: {
  rates: Rate[];
  areas: Location[];
  edits: Edit[];
  onEdit: (edit: Edit) => void;
  onDrop: (edit: Edit) => void;
}) {
  const agents = currentValue(rates, "agents_per_team", null);
  return (
    <div className="stack">
      {groupRates(rates).map(({ group, rates: inGroup }) => (
        <section key={group} className="c pad" aria-label={GROUP_WORDS[group].title}>
          <h3 className="flush">{GROUP_WORDS[group].title}</h3>
          <p className="muted small sub">{GROUP_WORDS[group].hint}</p>
          {inGroup.map((rate) => (
            <FigureRow
              key={rate.key}
              rate={rate}
              rates={rates}
              areas={areas}
              edits={edits.filter((e) => e.key === rate.key)}
              agentsPerTeam={agents}
              onEdit={onEdit}
              onDrop={onDrop}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function FigureRow({
  rate,
  rates,
  areas,
  edits,
  agentsPerTeam,
  onEdit,
  onDrop,
}: {
  rate: Rate;
  rates: Rate[];
  areas: Location[];
  edits: Edit[];
  agentsPerTeam: number | null;
  onEdit: (edit: Edit) => void;
  onDrop: (edit: Edit) => void;
}) {
  const currency = useCurrency();
  const [addingArea, setAddingArea] = useState(false);
  const label = rateLabel(rate.key);
  const plan = edits.find((e) => e.areaId === null);
  const forAreas = edits.filter((e) => e.areaId !== null);
  const ownAreas = rates.filter((r) => r.key === rate.key && r.location_id);
  const free = areas.filter((a) => !forAreas.some((e) => e.areaId === a.id));
  const tried = parseNumber(plan?.text ?? "");
  const perHundred = rate.key.endsWith(".households_per_team_day") && workersPer100(tried ?? rate.value, agentsPerTeam);

  return (
    <div className="divided">
      <div className="figure-row">
        <label htmlFor={`try-${rate.key}`}>{label}</label>
        <input
          id={`try-${rate.key}`}
          className={`i narrow${plan && tried !== null && tried !== rate.value ? " moved" : ""}`}
          inputMode="decimal"
          placeholder={formatNumber(rate.value)}
          value={plan?.toDefault ? "" : (plan?.text ?? "")}
          onChange={(e) => onEdit({ key: rate.key, areaId: null, text: e.target.value })}
        />
      </div>
      {canGoBack(rates, rate.key, null) &&
        (plan?.toDefault ? (
          <p className="small flush">
            Back to the usual {formatAmount(rate.default_value, rate.unit, currency)}{" "}
            <button className="q small" onClick={() => onDrop(plan)}>
              Undo
            </button>
          </p>
        ) : (
          <button
            className="q small"
            onClick={() => onEdit({ key: rate.key, areaId: null, text: "", toDefault: true })}
          >
            Back to the usual {formatAmount(rate.default_value, rate.unit, currency)}
          </button>
        ))}
      <div className="muted small">
        Now {formatAmount(rate.value, rate.unit, currency)}
        {rate.unit !== "money" && rate.unit ? ` ${unitLabel(rate.unit)}` : ""}
        {rate.value !== rate.default_value && <> · usually {formatAmount(rate.default_value, rate.unit, currency)}</>}
        {perHundred ? <> · ≈ {formatNumber(perHundred)} workers per 100 households a day</> : null}
        {ownAreas.map((r) => (
          <span key={r.location_id}>
            {" "}
            · {r.location_name}: {formatAmount(r.value, r.unit, currency)}
            {!forAreas.some((e) => e.areaId === r.location_id) && (
              <button
                className="q small"
                onClick={() => onEdit({ key: rate.key, areaId: r.location_id, text: "", toDefault: true })}
              >
                use the plan&apos;s figure
              </button>
            )}
          </span>
        ))}
      </div>
      {forAreas.map((edit) => (
        <AreaEdit key={edit.areaId} edit={edit} areas={areas} label={label} onEdit={onEdit} onDrop={onDrop} />
      ))}
      {addingArea ? (
        <select
          className="i auto small gap-above"
          aria-label={`${label}: for which health area`}
          value=""
          onChange={(e) => {
            if (!e.target.value) return;
            const value = currentValue(rates, rate.key, e.target.value);
            onEdit({ key: rate.key, areaId: e.target.value, text: value === null ? "" : String(value) });
            setAddingArea(false);
          }}
        >
          <option value="">Which health area?</option>
          {free.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      ) : (
        free.length > 0 && (
          <button className="q small" onClick={() => setAddingArea(true)}>
            Only for one health area…
          </button>
        )
      )}
    </div>
  );
}

function AreaEdit({
  edit,
  areas,
  label,
  onEdit,
  onDrop,
}: {
  edit: Edit;
  areas: Location[];
  label: string;
  onEdit: (edit: Edit) => void;
  onDrop: (edit: Edit) => void;
}) {
  const name = areas.find((a) => a.id === edit.areaId)?.name ?? "a health area";
  if (edit.toDefault)
    return (
      <div className="row tight small gap-above">
        <span className="grow">{name}: uses the plan&apos;s figure again</span>
        <button className="q small" onClick={() => onDrop(edit)}>
          Undo
        </button>
      </div>
    );
  return (
    <div className="row tight small gap-above">
      <label className="grow" htmlFor={`try-${edit.key}-${edit.areaId}`}>
        {name} only
      </label>
      <input
        id={`try-${edit.key}-${edit.areaId}`}
        className="i narrow moved"
        inputMode="decimal"
        aria-label={`${label}, ${name} only`}
        value={edit.text}
        onChange={(e) => onEdit({ ...edit, text: e.target.value })}
      />
      <button className="q small" onClick={() => onDrop(edit)}>
        Remove
      </button>
    </div>
  );
}
