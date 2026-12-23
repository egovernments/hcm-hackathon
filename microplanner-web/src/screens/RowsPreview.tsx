import { api } from "../api/client";
import { Chip, ErrorNote, Spinner, useLoad } from "../components/ui";
import { SKIP_REASON } from "../labels";

/** The rows of a sheet as typed, with what happened to each once the sheet is confirmed. */
export function RowsPreview({ planId, sheetId }: { planId: string; sheetId: string }) {
  const rows = useLoad(() => api.rows(planId, sheetId, 0, 200), [planId, sheetId]);
  if (rows.error) return <ErrorNote error={rows.error} />;
  if (!rows.data) return <Spinner label="Loading rows…" />;

  const letters = Array.from(new Set(rows.data.rows.flatMap((r) => Object.keys(r.raw_cells)))).sort(
    (a, b) => a.length - b.length || a.localeCompare(b),
  );
  return (
    <div className="c scroll rise" style={{ marginTop: 10, maxHeight: 420, overflowY: "auto" }}>
      <table className="t">
        <thead>
          <tr>
            <th>#</th>
            {letters.map((l) => (
              <th key={l}>{l}</th>
            ))}
            <th>Used?</th>
          </tr>
        </thead>
        <tbody>
          {rows.data.rows.map((r) => (
            <tr key={r.id} className={r.status === "skipped" ? "skip" : ""}>
              <td className="muted">{r.row_number}</td>
              {letters.map((l) => (
                <td
                  key={l}
                  title={r.filled_down?.[l] ? `Empty in the file; filled from ${r.filled_down[l]}` : undefined}
                >
                  {String(r.raw_cells[l] ?? "")}
                </td>
              ))}
              <td>
                {r.status === "kept" && <Chip tone="green">Used</Chip>}
                {r.status === "skipped" && <Chip>Skipped: {SKIP_REASON[r.skip_reason ?? ""] ?? r.skip_reason}</Chip>}
                {r.status === "pending" && <span className="muted small">not read yet</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small flush rows-note">
        {rows.data.next_after !== null && `First ${rows.data.rows.length} of ${rows.data.total_rows} rows. `}
        Cells that look like names, phone numbers or e-mail addresses are not shown: they are never kept with the plan.
      </p>
    </div>
  );
}
