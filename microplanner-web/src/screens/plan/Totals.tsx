// The plan's totals: the tiles at the top, what the last change did to them, and the table by health area.

import type { PlanSummary, Total } from "../../api/types";
import { formatNumber } from "../../labels";

/** `before`: the totals before the last change, to show the difference on each tile. */
export function TotalTiles({ totals, before }: { totals: Total[]; before: Total[] | null }) {
  return (
    <div className="tiles">
      {totals.map((t) => {
        const was = before?.find((b) => b.field === t.field)?.value;
        return (
          <div key={t.field} className="c tile">
            <span className="muted">{t.label}</span>
            <span className="v">{formatNumber(t.value)}</span>
            <span className="d">
              {was !== undefined && was !== t.value ? (
                <Delta from={was} to={t.value} />
              ) : (
                <span className="muted">{t.unit}</span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Delta({ from, to }: { from: number; to: number }) {
  const diff = to - from;
  return (
    <strong>
      {diff > 0 ? "+" : "−"}
      {formatNumber(Math.abs(diff))} (was {formatNumber(from)})
    </strong>
  );
}

/** "Population: 4,281 → 4,761" for every total the last change moved. */
export function BeforeAfter({ before, after }: { before: Total[]; after: Total[] }) {
  const moved = after.filter((t) => {
    const was = before.find((b) => b.field === t.field)?.value;
    return was !== undefined && was !== t.value;
  });
  if (!moved.length) return <div className="small">No total changed.</div>;
  return (
    <div className="row small">
      {moved.map((t) => (
        <span key={t.field}>
          {t.label}: {formatNumber(before.find((b) => b.field === t.field)?.value)} →{" "}
          <strong>{formatNumber(t.value)}</strong>
        </span>
      ))}
    </div>
  );
}

export function AreaTable({ summary }: { summary: PlanSummary }) {
  const fields = summary.totals.map((t) => t.field);
  return (
    <div className="c scroll">
      <table className="t">
        <thead>
          <tr>
            <th>Health area</th>
            {summary.totals.map((t) => (
              <th key={t.field} className="r">
                {t.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.areas.map((a) => (
            <tr key={a.location_id}>
              <th scope="row">{a.name}</th>
              {fields.map((f) => (
                <td key={f} className="r">
                  {formatNumber(a.values[f])}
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
                {formatNumber(t.value)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
