// Small charts drawn with plain SVG and HTML: no chart library. Each has a text alternative.
import { num } from "../lib/format";

/** Deliveries per hour of the day, for one worker. `hot` marks the hours the flag is about. */
export function HourlyChart({ data, hot }: { data: { h: number; n: number }[]; hot: (hour: number) => boolean }) {
  if (data.length === 0) return <p className="muted small">No deliveries have been recorded.</p>;
  const byHour = new Map(data.map((d) => [d.h, d.n]));
  const first = Math.min(8, ...data.map((d) => d.h));
  const last = Math.max(15, ...data.map((d) => d.h));
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const top = Math.max(1, ...data.map((d) => d.n));
  const slot = 640 / hours.length;
  const label = (h: number) => `${String(h).padStart(2, "0")}:00`;
  const text = hours.map((h) => `${label(h)} ${byHour.get(h) ?? 0}`).join(", ");
  return (
    <svg className="chart" viewBox="0 0 640 210" role="img" aria-label={`Deliveries by hour: ${text}`}>
      <line x1="0" y1="180" x2="640" y2="180" className="axis" />
      {hours.map((h, i) => {
        const n = byHour.get(h) ?? 0;
        const height = (n / top) * 150;
        const mid = i * slot + slot / 2;
        return (
          <g key={h} textAnchor="middle">
            {n > 0 && (
              <>
                <rect
                  x={mid - slot * 0.33}
                  y={180 - height}
                  width={slot * 0.66}
                  height={height}
                  rx={4}
                  className={hot(h) ? "hot" : "calm"}
                />
                <text x={mid} y={172 - height} className="n">
                  {n}
                </text>
              </>
            )}
            <text x={mid} y={201} className="l">
              {hours.length > 11 ? h : label(h)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** One horizontal bar per row, for counts. */
export function BarList({
  rows,
  max,
  colour = "#0b5f58",
  unit = "",
}: {
  rows: { label: string; value: number }[];
  max?: number;
  colour?: string;
  unit?: string;
}) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="bl">{r.label}</span>
          <span className="bt">
            <i style={{ width: `${Math.max(2, (r.value / top) * 100)}%`, background: colour }} />
          </span>
          <span className="bv">
            {num(r.value, 1)}
            {unit}
          </span>
        </li>
      ))}
    </ul>
  );
}
