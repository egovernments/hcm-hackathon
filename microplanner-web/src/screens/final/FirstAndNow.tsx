// The totals of the first plan next to the final ones: what all the answers together changed.

import type { PlanSummary } from "../../api/types";
import { formatNumber } from "../../labels";

export function FirstAndNow({ summary }: { summary: PlanSummary }) {
  const first = summary.first?.totals ?? null;
  return (
    <div className="c scroll">
      <table className="t">
        <thead>
          <tr>
            <th>Total</th>
            {first && <th className="r">First plan (from your files)</th>}
            <th className="r">Final plan</th>
            {first && <th className="r">Change</th>}
          </tr>
        </thead>
        <tbody>
          {summary.totals.map((t) => {
            const was = first?.[t.field];
            const diff = was === undefined ? null : t.value - was;
            return (
              <tr key={t.field} className={diff ? "total-row" : undefined}>
                <th scope="row" className={diff ? undefined : "light"}>
                  {t.label}
                </th>
                {first && <td className="r">{was === undefined ? "—" : formatNumber(was)}</td>}
                <td className="r">{formatNumber(t.value)}</td>
                {first && (
                  <td className="r">
                    {diff === null
                      ? "—"
                      : diff === 0
                        ? "same"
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
