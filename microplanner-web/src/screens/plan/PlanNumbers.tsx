// The numbers of the whole plan, one health area or one site, next to the map; and the table of all of them.

import type { AreaFigures, Location, PlanSummary } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { formatPercent } from "../../lib/format";
import { costParts, formatMoney } from "../../lib/money";
import { codeLabel, fieldLabel, formatNumber, plural } from "../../labels";

/** A health area, or a site when the plan has only one health area. */
export interface Unit {
  id: string;
  name: string;
  values: Record<string, number>;
  /** Sites only: how the nets get there. */
  vehicle: string | null;
  /** Sites only. */
  villages: number | null;
  /** Health areas only: the outside sources. */
  figures: AreaFigures | null;
}

export function unitsOf(summary: PlanSummary, places: Location[], areas: AreaFigures[]): Unit[] {
  if (summary.areas.length > 1)
    return summary.areas.map((a) => ({
      id: a.location_id,
      name: a.name,
      values: a.values,
      vehicle: null,
      villages: null,
      figures: areas.find((f) => f.location_id === a.location_id) ?? null,
    }));
  return places
    .filter((p) => p.level === "site")
    .map((site) => ({
      id: site.id,
      name: site.name,
      values: Object.fromEntries(
        Object.entries(site.numbers).flatMap(([field, n]) =>
          typeof n.final_value === "number" ? [[field, n.final_value]] : [],
        ),
      ),
      vehicle: codeLabel(String(site.numbers.transport_mode?.final_value ?? "")),
      villages: places.filter((p) => p.level === "settlement" && p.served_by_id === site.id).length,
      figures: null,
    }));
}

const LINES: { field: string; label: string; beside?: string; unit?: string }[] = [
  { field: "population", label: "People", beside: "households", unit: "households" },
  { field: "nets", label: "Nets", beside: "bales", unit: "bales" },
  { field: "teams", label: "Teams", beside: "agents", unit: "distributors" },
  { field: "trips", label: "Trips" },
];

export function NumbersPanel({
  name,
  values,
  isAll,
  places,
  onAll,
  onHow,
}: {
  name: string;
  values: Record<string, number>;
  isAll: boolean;
  /** The sites of the chosen health area, to see what is behind its numbers. */
  places: Location[];
  onAll: () => void;
  /** "Where does this number come from?", for one site. Empty: a sum of many. */
  onHow?: (field: string) => void;
}) {
  const currency = useCurrency();
  const parts = costParts(Object.entries(values).map(([field, value]) => ({ field, value, label: fieldLabel(field) })));
  const number = (field: string, text: string) =>
    onHow ? (
      <button
        className="n"
        aria-label={`${fieldLabel(field)}: ${text}. See how it was made`}
        onClick={() => onHow(field)}
      >
        {text}
      </button>
    ) : (
      <strong>{text}</strong>
    );
  return (
    <section className="c pad numbers" aria-label="The numbers" aria-live="polite">
      <div className="row tight">
        <h2 className="grow flush">{name}</h2>
        {!isAll && (
          <button className="q small" onClick={onAll}>
            Whole plan
          </button>
        )}
      </div>
      <dl>
        {LINES.filter((l) => values[l.field] !== undefined).map((l) => (
          <div key={l.field}>
            <dt>{l.label}</dt>
            <dd>
              {number(l.field, formatNumber(values[l.field]))}
              {l.beside && values[l.beside] !== undefined && (
                <span className="muted small">
                  {l.field === "teams" ? "with" : "in"} {formatNumber(values[l.beside])} {l.unit}
                </span>
              )}
            </dd>
          </div>
        ))}
        {values.total_cost !== undefined && (
          <div>
            <dt>Cost</dt>
            <dd>{number("total_cost", formatMoney(values.total_cost, currency))}</dd>
          </div>
        )}
      </dl>
      {parts.length > 0 && (
        <p className="muted small">{parts.map((p) => `${p.label} ${formatMoney(p.value, currency)}`).join(", ")}</p>
      )}
      {places.length > 0 && (
        <>
          <h3>Its sites</h3>
          <ul className="list small">
            {places.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                <span className="block muted">
                  {formatNumber(s.numbers.population?.final_value)} people, {formatNumber(s.numbers.nets?.final_value)}{" "}
                  nets
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {onHow && <p className="muted small flush">Click a number to see how it was made.</p>}
    </section>
  );
}

export function UnitTable({
  units,
  total,
  limit,
  picked,
  onPick,
}: {
  units: Unit[];
  total: Record<string, number>;
  limit: number;
  picked: string | null;
  onPick: (id: string) => void;
}) {
  const currency = useCurrency();
  const areas = units.some((u) => u.figures);
  const compared = units.some((u) => u.figures?.registered);
  const worldpop = units.some((u) => u.figures?.worldpop);
  const costed = total.total_cost !== undefined;
  const sum = (source: "registered" | "worldpop") => units.reduce((n, u) => n + (u.figures?.[source]?.value ?? 0), 0);
  return (
    <div className="c scroll">
      <table className="t">
        <thead>
          <tr>
            <th>{areas ? "Health area" : "Site"}</th>
            {!areas && <th className="r">Villages</th>}
            <th className="r">People</th>
            {compared && <th className="r">Last campaign</th>}
            {compared && <th className="r">Difference</th>}
            {worldpop && <th className="r">WorldPop</th>}
            <th className="r">Nets</th>
            <th className="r">Teams</th>
            <th className="r">Trips</th>
            {!areas && <th>By</th>}
            {costed && <th className="r">Cost</th>}
          </tr>
        </thead>
        <tbody>
          {units.map((u) => {
            const gap = u.figures?.registered?.gap_percent ?? null;
            return (
              <tr key={u.id} className={u.id === picked ? "picked" : undefined}>
                <th scope="row">
                  <button className="link-button" aria-pressed={u.id === picked} onClick={() => onPick(u.id)}>
                    {u.name}
                  </button>
                </th>
                {!areas && <td className="r">{formatNumber(u.villages)}</td>}
                <td className="r">{formatNumber(u.values.population)}</td>
                {compared && <td className="r">{formatNumber(u.figures?.registered?.value)}</td>}
                {compared && (
                  <td className="r">
                    {gap === null ? (
                      "—"
                    ) : Math.abs(gap) > limit ? (
                      <span className="k amber">Check, {formatPercent(gap)}</span>
                    ) : (
                      formatPercent(gap)
                    )}
                  </td>
                )}
                {worldpop && <td className="r">{formatNumber(u.figures?.worldpop?.value)}</td>}
                <td className="r">{formatNumber(u.values.nets)}</td>
                <td className="r">{formatNumber(u.values.teams)}</td>
                <td className="r">{formatNumber(u.values.trips)}</td>
                {!areas && <td>{u.vehicle}</td>}
                {costed && <td className="r">{formatMoney(u.values.total_cost, currency)}</td>}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th>{plural(units.length, areas ? "health area" : "site")}</th>
            {!areas && <td className="r">{formatNumber(units.reduce((n, u) => n + (u.villages ?? 0), 0))}</td>}
            <td className="r">{formatNumber(total.population)}</td>
            {compared && <td className="r">{formatNumber(sum("registered"))}</td>}
            {compared && <td />}
            {worldpop && <td className="r">{formatNumber(sum("worldpop"))}</td>}
            <td className="r">{formatNumber(total.nets)}</td>
            <td className="r">{formatNumber(total.teams)}</td>
            <td className="r">{formatNumber(total.trips)}</td>
            {!areas && <td />}
            {costed && <td className="r">{formatMoney(total.total_cost, currency)}</td>}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
