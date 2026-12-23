// What the plan costs: by kind (transport, staff, nets) and by health area. Only for plans with standard figures.

import type { PlanSummary } from "../../api/types";
import { useCurrency } from "../../components/Currency";
import { formatPercent } from "../../lib/format";
import { COST_FIELDS, costParts, formatMoney } from "../../lib/money";

export function CostCard({ summary, note }: { summary: PlanSummary; note: string | null }) {
  const currency = useCurrency();
  const parts = costParts(summary.totals);
  const total = summary.totals.find((t) => t.field === "total_cost");
  if (!total || !parts.length) return null;
  const columns = summary.totals.filter((t) => COST_FIELDS.includes(t.field));
  return (
    <div className="c pad">
      <p className="flush">
        The plan costs <strong>{formatMoney(total.value, currency)}</strong>.
      </p>
      <ul className="list cost-parts">
        {parts.map((p) => (
          <li key={p.field}>
            <span className="grow">{p.label}</span> <strong>{formatMoney(p.value, currency)}</strong>{" "}
            <span className="muted small">{formatPercent(p.share).replace("+", "")}</span>
            <div className="share" aria-hidden="true">
              <div style={{ width: `${Math.min(100, p.share)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {summary.areas.length > 0 && (
        <div className="scroll gap-above">
          <table className="t">
            <thead>
              <tr>
                <th>Health area</th>
                {columns.map((c) => (
                  <th key={c.field} className="r">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {summary.areas.map((a) => (
                <tr key={a.location_id}>
                  <th scope="row">{a.name}</th>
                  {columns.map((c) => (
                    <td key={c.field} className="r">
                      {formatMoney(a.values[c.field], currency)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {note && <p className="muted small gap-above flush">{note}</p>}
    </div>
  );
}
