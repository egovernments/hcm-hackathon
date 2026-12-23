// The plan's totals: the tiles at the top, what the last change did to them, and the table by health area.
// Amounts of money are in the currency of the plan's standard figures.

import type { PlanSummary, Total } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { formatNumber, unitLabel } from "../../labels";
import { formatAmount, formatMoneyChange, isMoney } from "../../lib/money";

/** `before`: the totals before the last change, to show the difference on each tile. */
export function TotalTiles({ totals, before }: { totals: Total[]; before: Total[] | null }) {
  const currency = useCurrency();
  return (
    <div className="tiles">
      {totals.map((t) => {
        const was = before?.find((b) => b.field === t.field)?.value;
        return (
          <div key={t.field} className="c tile">
            <span className="muted">{t.label}</span>
            <span className={isMoney(t.unit) ? "v money" : "v"}>{formatAmount(t.value, t.unit, currency)}</span>
            <span className="d">
              {was !== undefined && was !== t.value ? (
                <Delta total={t} from={was} currency={currency} />
              ) : (
                <span className="muted">{isMoney(t.unit) ? "" : unitLabel(t.unit, currency)}</span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Delta({ total, from, currency }: { total: Total; from: number; currency: string | null }) {
  const diff = total.value - from;
  if (isMoney(total.unit))
    return (
      <strong>
        {formatMoneyChange(diff, currency)} (was {formatAmount(from, total.unit, currency)})
      </strong>
    );
  return (
    <strong>
      {diff > 0 ? "+" : "−"}
      {formatNumber(Math.abs(diff))} (was {formatNumber(from)})
    </strong>
  );
}

/** "Population: 4,281 → 4,761" for every total the last change moved. */
export function BeforeAfter({ before, after }: { before: Total[]; after: Total[] }) {
  const currency = useCurrency();
  const moved = after.filter((t) => {
    const was = before.find((b) => b.field === t.field)?.value;
    return was !== undefined && was !== t.value;
  });
  if (!moved.length) return <div className="small">No total changed.</div>;
  return (
    <div className="row small">
      {moved.map((t) => (
        <span key={t.field}>
          {t.label}: {formatAmount(before.find((b) => b.field === t.field)?.value, t.unit, currency)} →{" "}
          <strong>{formatAmount(t.value, t.unit, currency)}</strong>
        </span>
      ))}
    </div>
  );
}

export function AreaTable({ summary }: { summary: PlanSummary }) {
  const currency = useCurrency();
  return (
    <div className="c scroll">
      <table className="t">
        <thead>
          <tr>
            <th>Health area</th>
            {summary.totals.map((t) => (
              <th key={t.field} className="r">
                {t.label}
                {isMoney(t.unit) && currency && <span className="muted"> ({currency})</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.areas.map((a) => (
            <tr key={a.location_id}>
              <th scope="row">{a.name}</th>
              {summary.totals.map((t) => (
                <td key={t.field} className="r">
                  {formatAmount(a.values[t.field], t.unit, null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            {summary.totals.map((t) => (
              <td key={t.field} className="r">
                {formatAmount(t.value, t.unit, null)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
