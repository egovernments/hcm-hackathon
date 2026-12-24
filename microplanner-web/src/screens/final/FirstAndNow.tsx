// The totals of the first plan next to the ones now: what all the answers together changed, the cost in money.

import type { PlanSummary } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { formatNumber } from "../../labels";
import { costFirst, formatAmount, formatMoneyChange, isMoney } from "../../lib/money";

export function FirstAndNow({ summary, isFinal }: { summary: PlanSummary; isFinal: boolean }) {
  const first = summary.first?.totals ?? null;
  const currency = useCurrency();
  return (
    <div className="c scroll">
      <table className="t">
        <thead>
          <tr>
            <th>Total</th>
            {first && <th className="r">First plan (from your files)</th>}
            <th className="r">{isFinal ? "Final plan" : "Now"}</th>
            {first && <th className="r">Change</th>}
          </tr>
        </thead>
        <tbody>
          {costFirst(summary.totals).map((t) => {
            const was = first?.[t.field];
            const diff = was === undefined ? null : t.value - was;
            return (
              <tr key={t.field} className={diff ? "total-row" : undefined}>
                <th scope="row" className={diff ? undefined : "light"}>
                  {t.label}
                </th>
                {first && <td className="r">{was === undefined ? "—" : formatAmount(was, t.unit, currency)}</td>}
                <td className="r">{formatAmount(t.value, t.unit, currency)}</td>
                {first && (
                  <td className="r">
                    {diff === null
                      ? "—"
                      : diff === 0
                        ? "same"
                        : isMoney(t.unit)
                          ? formatMoneyChange(diff, currency)
                          : `${diff > 0 ? "+" : "−"}${formatNumber(Math.abs(diff))}`}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
