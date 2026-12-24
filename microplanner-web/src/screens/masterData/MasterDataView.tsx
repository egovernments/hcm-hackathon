// One version of the standard figures, grouped: workforce by area type, vehicles with the roads they can use, road
// factors, unit costs, and how a place gets its area type. Only to read.

import type { FigureTable, MasterData } from "../../api/types";
import { Chip } from "../../components/ui";
import { workersPer100 } from "../../lib/figures";
import { formatAmount } from "../../lib/money";
import { codeLabel, formatNumber, rateLabel, unitLabel } from "../../labels";

const COLUMN_WORDS: Record<string, string> = {
  households_per_team_day: "Households a team covers in a day",
  walk_km: "Walks in a day (km)",
  bales_per_trip: "Bales per trip",
  cost_per_km: "Cost per km",
  cost_per_day: "Cost per day",
  fuel_l_per_km: "Fuel per km (litres)",
  distance_factor: "Longer than a straight line",
  cost_factor: "Dearer per km",
  min_buildings_per_km2: "From this many buildings per km²",
};

/** `agentsPerTeam`: the plan's, to say "≈ N workers per 100 households"; empty outside a plan. */
export function MasterDataView({ data, agentsPerTeam }: { data: MasterData; agentsPerTeam: number | null }) {
  const { tables } = data;
  return (
    <section className="c pad stack" aria-label={data.label}>
      <div className="row">
        <h2 className="grow flush">
          {data.label} <Chip tone="blue">Version {data.version}</Chip>{" "}
          {!data.is_active && <Chip>No longer offered</Chip>}
        </h2>
        <span className="muted">Amounts in {data.currency}</span>
      </div>
      {data.note && <p className="note flush">{data.note}</p>}

      {tables.area_norm && (
        <Table
          title="Workforce by area type"
          table={tables.area_norm}
          currency={data.currency}
          extra={
            agentsPerTeam
              ? {
                  title: "Workers per 100 households a day",
                  cell: (row) => {
                    const column = tables.area_norm?.columns.indexOf("households_per_team_day") ?? -1;
                    const per = workersPer100(row[column] ?? 0, agentsPerTeam);
                    return per === null ? "—" : `≈ ${formatNumber(per)}`;
                  },
                }
              : undefined
          }
        />
      )}
      {tables.vehicle && (
        <Table
          title="Vehicles"
          table={tables.vehicle}
          currency={data.currency}
          extra={{
            title: "Roads it can use",
            cell: (_row, name) => {
              const roads = tables.vehicle?.roads[name] ?? [];
              return roads.length ? roads.map((r) => codeLabel(r).toLowerCase()).join(", ") : "waterways only";
            },
          }}
        />
      )}
      {tables.road && <Table title="Roads" table={tables.road} currency={data.currency} />}

      {data.rates.length > 0 && (
        <div>
          <h3>Unit costs and other figures</h3>
          <table className="t">
            <tbody>
              {data.rates.map((r) => (
                <tr key={r.key}>
                  <th scope="row">
                    {rateLabel(r.key)}
                    {r.note && <span className="muted small block">{r.note}</span>}
                  </th>
                  <td className="r">{formatAmount(r.value, r.unit, data.currency)}</td>
                  <td className="muted small">{r.unit === "money" ? "" : unitLabel(r.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tables.area_class && (
        <Table title="How a village gets its area type" table={tables.area_class} currency={data.currency} />
      )}
    </section>
  );
}

function Table({
  title,
  table,
  currency,
  extra,
}: {
  title: string;
  table: FigureTable;
  currency: string;
  extra?: { title: string; cell: (row: number[], name: string) => string };
}) {
  return (
    <div className="scroll">
      <h3>{title}</h3>
      <table className="t">
        <thead>
          <tr>
            <th />
            {table.columns.map((c) => (
              <th key={c} className="r">
                {COLUMN_WORDS[c] ?? c}
                {table.units[c] === "money" && <span className="muted"> ({currency})</span>}
              </th>
            ))}
            {extra && <th>{extra.title}</th>}
          </tr>
        </thead>
        <tbody>
          {Object.entries(table.rows).map(([name, row]) => (
            <tr key={name}>
              <th scope="row">{codeLabel(name)}</th>
              {row.map((value, i) => (
                <td key={table.columns[i] ?? i} className="r">
                  {formatNumber(value)}
                </td>
              ))}
              {extra && <td className="small">{extra.cell(row, name)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
