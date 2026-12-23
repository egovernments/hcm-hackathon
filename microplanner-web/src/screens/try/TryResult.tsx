// The right of "Try it out": the totals now and with the tried figures, the differences marked, the cost by kind,
// and the health areas and sites that change most. Worked out by the server in memory.

import type { TotalChange, Tried } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { ErrorNote } from "../../components/ui";
import { fieldLabel, formatNumber } from "../../labels";
import {
  changeWords,
  COST_FIELDS,
  costFirst,
  formatAmount,
  formatChange,
  formatMoney,
  formatMoneyChange,
  isMoney,
} from "../../lib/money";
import { areasThatChangeMost, sitesThatChangeMost } from "../../lib/tryOut";

export function TryResult({
  tried,
  loading,
  error,
  anything,
}: {
  tried: Tried | null;
  loading: boolean;
  error: unknown;
  /** The user tried at least one figure. */
  anything: boolean;
}) {
  const currency = useCurrency() ?? tried?.currency ?? null;
  if (!anything)
    return (
      <div className="c pad">
        <h3 className="flush">The result</h3>
        <p className="muted flush">Change a figure on the left: the plan is worked out again here at once.</p>
      </div>
    );
  return (
    <div className="stack" aria-busy={loading}>
      <ErrorNote error={error} />
      {loading && (
        <p className="muted small flush" role="status">
          Working it out…
        </p>
      )}
      {tried && (
        <>
          <Totals totals={tried.totals} currency={currency} />
          <CostByKind totals={tried.totals} currency={currency} />
          <MostChanged tried={tried} currency={currency} />
        </>
      )}
    </div>
  );
}

function Totals({ totals, currency }: { totals: TotalChange[]; currency: string | null }) {
  return (
    <div className="c scroll">
      <table className="t" aria-label="Totals now and tried">
        <thead>
          <tr>
            <th>Total</th>
            <th className="r">Now</th>
            <th className="r">Tried</th>
            <th className="r">Difference</th>
          </tr>
        </thead>
        <tbody>
          {costFirst(totals).map((t) => {
            const diff = t.after - t.before;
            const tone = diff === 0 ? "" : isMoney(t.unit) ? (diff < 0 ? "better" : "worse") : "";
            return (
              <tr key={t.field} className={diff ? "moved" : undefined}>
                <th scope="row" className={diff ? undefined : "light"}>
                  {t.label}
                </th>
                <td className="r">{formatAmount(t.before, t.unit, currency)}</td>
                <td className="r">{formatAmount(t.after, t.unit, currency)}</td>
                <td className={`r ${tone}`.trim()}>
                  {diff === 0 ? "same" : isMoney(t.unit) ? formatMoneyChange(diff, currency) : formatChange(diff)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function CostByKind({ totals, currency }: { totals: TotalChange[]; currency: string | null }) {
  const parts = totals.filter((t) => COST_FIELDS.includes(t.field) && t.field !== "total_cost");
  if (!parts.length) return null;
  return (
    <div className="c pad">
      <h3 className="flush">Cost by kind</h3>
      <ul className="list">
        {parts.map((t) => (
          <li key={t.field}>
            {t.label}: {formatMoney(t.before, currency)} → <strong>{formatMoney(t.after, currency)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MostChanged({ tried, currency }: { tried: Tried; currency: string | null }) {
  const areas = areasThatChangeMost(tried.areas);
  const sites = sitesThatChangeMost(tried.sites);
  if (!areas.length && !sites.length) return <p className="muted flush">No health area or site changes.</p>;
  return (
    <div className="c pad">
      {areas.length > 0 && (
        <>
          <h3 className="flush">Health areas that change most</h3>
          <ul className="list">
            {areas.map((a) => (
              <li key={a.location_id}>
                <strong>{a.name}</strong>: {changeWords(a.totals, currency).slice(0, 2).join("; ")}
              </li>
            ))}
          </ul>
        </>
      )}
      {sites.length > 0 && (
        <>
          <h3>Sites that change most</h3>
          <ul className="list">
            {sites.map((s) => (
              <li key={s.location_id}>
                <strong>{s.name}</strong>:{" "}
                {s.changes
                  .slice(0, 3)
                  .map(
                    (c) =>
                      `${fieldLabel(c.field).toLowerCase()} ${show(c.field, c.before, currency)} → ${show(c.field, c.after, currency)}`,
                  )
                  .join(", ")}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function show(field: string, value: number | string | null, currency: string | null): string {
  return COST_FIELDS.includes(field) && typeof value === "number" ? formatMoney(value, currency) : formatNumber(value);
}
