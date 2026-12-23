// The left of "Try it out": the plan's figures by group, each with its usual and current value, and a field to try
// another one for the whole plan or for one health area.

import { useState } from "react";
import type { Location, Rate } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { GROUP_WORDS, groupRates, workersPer100, type FigureGroup } from "../../lib/figures";
import { formatAmount } from "../../lib/money";
import { parseNumber } from "../../lib/parse";
import { canGoBack, currentValue, type Edit } from "../../lib/tryOut";
import { formatNumber, plural, rateLabel, unitLabel } from "../../labels";

/** Open at first: the figures planners change most. A group with a tried figure opens too. */
const OPEN_AT_FIRST: FigureGroup[] = ["area_norm", "cost"];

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
  const groups = groupRates(rates);
  const [open, setOpen] = useState<Set<FigureGroup>>(() => new Set(OPEN_AT_FIRST));
  // A field typed empty again is not a figure tried.
  const triedIn = (inGroup: Rate[]) =>
    edits.filter((e) => (e.toDefault || e.text.trim() !== "") && inGroup.some((r) => r.key === e.key)).length;
  const allOpen = groups.every((g) => open.has(g.group));
  const toggle = (group: FigureGroup, isOpen: boolean) =>
    setOpen((now) => {
      const next = new Set(now);
      if (isOpen) next.add(group);
      else next.delete(group);
      return next;
    });

  return (
    <div className="stack tight">
      <div className="row tight">
        <span className="muted small grow">Open a group to change its figures.</span>
        <button
          type="button"
          className="q small"
          onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.group)))}
        >
          {allOpen ? "Close all" : "Open all"}
        </button>
      </div>
      {groups.map(({ group, rates: inGroup }) => {
        const tried = triedIn(inGroup);
        return (
          <details
            key={group}
            className="c figure-group"
            open={open.has(group) || tried > 0}
            onToggle={(e) => toggle(group, (e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary>
              <span className="grow">
                <strong>{GROUP_WORDS[group].title}</strong>
                <span className="muted small"> · {plural(inGroup.length, "figure")}</span>
              </span>
              {tried > 0 && <span className="k amber">{tried} tried</span>}
            </summary>
            <div className="pad-inner" aria-label={GROUP_WORDS[group].title} role="group">
              <p className="muted small sub flush">{GROUP_WORDS[group].hint}</p>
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
            </div>
          </details>
        );
      })}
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
      {plan?.toDefault && (
        <p className="small flush">
          Back to the usual {formatAmount(rate.default_value, rate.unit, currency)}{" "}
          <button className="q small" onClick={() => onDrop(plan)}>
            Undo
          </button>
        </p>
      )}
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
        {canGoBack(rates, rate.key, null) && !plan?.toDefault && (
          <>
            {" · "}
            <button
              className="q small"
              onClick={() => onEdit({ key: rate.key, areaId: null, text: "", toDefault: true })}
            >
              back to the usual
            </button>
          </>
        )}
        {free.length > 0 && !addingArea && (
          <>
            {" · "}
            <button className="q small" onClick={() => setAddingArea(true)}>
              only for one health area…
            </button>
          </>
        )}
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
      ) : null}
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
